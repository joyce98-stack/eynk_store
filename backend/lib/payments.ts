import crypto from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { orders, payments, type Order } from "@/db/schema";
import { logAudit, notify, notifyStoreTeam, type DbOrTx } from "./audit";
import { hashToken } from "./auth";
import { moneyDue, paymentStatusFor } from "./money";
import { checkMpesaReadiness, queryStkPush, sendStkPush } from "./mpesa";
import { normalizePhone } from "./phone";
import { ApiError } from "./utils";

/**
 * The payment record. Every prompt, Till code, cash collection and refund is its own row, and an
 * order's amountPaid is always recalculated from the completed rows, so nothing is counted twice or lost.
 */

/** How long a prompt blocks a second one, so a customer is not charged twice. */
export const PROMPT_WINDOW_MS = 3 * 60_000;
const GIVE_UP_MS = 24 * 3600_000;
const MAX_PROMPTS_PER_HOUR = 6;

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

export async function lockOrder(tx: DbOrTx, orderId: number): Promise<Order> {
  const rows = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1).for("update");
  if (!rows[0]) throw new ApiError(404, "Order not found.");
  return rows[0];
}

export async function recalcOrder(tx: DbOrTx, order: Order): Promise<Order> {
  const rows = await tx
    .select({ amount: payments.amount, status: payments.status })
    .from(payments)
    .where(eq(payments.orderId, order.id));
  const amountPaid = rows.filter((r) => r.status === "completed").reduce((s, r) => s + r.amount, 0);
  const paymentStatus = paymentStatusFor(order, amountPaid, rows.some((r) => r.status === "pending"));
  await tx
    .update(orders)
    .set({ amountPaid, paymentStatus, updatedAt: new Date() })
    .where(eq(orders.id, order.id));
  const updated = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1);
  return updated[0];
}

async function announceMoney(tx: DbOrTx, before: Order, after: Order, amount: number, reference: string) {
  const { balanceDue, overpaid } = moneyDue(after);
  await notify(
    {
      userId: after.customerId,
      title: `${kes(amount)} received for ${after.orderNumber}`,
      body: `${reference ? `Reference ${reference}. ` : ""}${
        after.status === "cancelled"
          ? "This order was already cancelled, so the store will contact you about a refund."
          : balanceDue > 0
            ? `Balance of ${kes(balanceDue)} is due on delivery.`
            : "Your order is paid in full."
      }`,
      type: "payment",
      orderId: after.id,
    },
    tx
  );
  const depositJustPaid =
    after.depositAmount > 0 && before.amountPaid < before.depositAmount && after.amountPaid >= after.depositAmount;
  if (after.status === "cancelled" || overpaid > 0) {
    await notifyStoreTeam(
      {
        title: `Refund needed: ${after.orderNumber}`,
        body:
          after.status === "cancelled"
            ? `${kes(amount)} arrived after the order was cancelled.`
            : `The customer has paid ${kes(overpaid)} too much.`,
        type: "payment",
        orderId: after.id,
      },
      tx
    );
  } else if (depositJustPaid) {
    await notifyStoreTeam(
      {
        title: `Deposit paid: ${after.orderNumber}`,
        body: `${after.customerName} paid ${kes(amount)}. The order is ready to confirm.`,
        type: "payment",
        orderId: after.id,
      },
      tx
    );
  }
}

/** Is this M-Pesa code already used on another payment? Stops one code paying for two orders. */
async function codeInUse(tx: DbOrTx, reference: string, exceptId = 0) {
  if (!reference) return false;
  const rows = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        sql`upper(${payments.reference}) = ${reference.toUpperCase()}`,
        inArray(payments.status, ["pending", "completed"]),
        ne(payments.id, exceptId)
      )
    )
    .limit(1);
  return rows.length > 0;
}

function cleanCode(value: unknown) {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "").slice(0, 40);
}

/** Records money the store has actually received. Call with the order already locked. */
export async function recordReceived(
  tx: DbOrTx,
  before: Order,
  p: { amount: number; method: "mpesa" | "till" | "cash"; reference?: string; note: string; by: string; byId?: number }
) {
  const reference = cleanCode(p.reference);
  if (await codeInUse(tx, reference)) {
    throw new ApiError(400, `Code ${reference} is already recorded on a payment. Check it was not entered twice.`);
  }
  await tx.insert(payments).values({
    orderId: before.id,
    method: p.method,
    purpose: moneyDue(before).purpose,
    amount: p.amount,
    phone: before.customerPhone,
    status: "completed",
    reference,
    resultDesc: p.note,
    confirmedByName: p.by,
  });
  const after = await recalcOrder(tx, before);
  await announceMoney(tx, before, after, p.amount, reference);
  await logAudit(
    {
      actorId: p.byId,
      actorName: p.by,
      action: "payment.recorded",
      entity: "order",
      entityId: before.id,
      details: { amount: p.amount, method: p.method, reference },
    },
    tx
  );
  return after;
}

// ---------------------------------------------------------------- M-Pesa prompts

export interface PromptResult {
  sent: boolean;
  message: string;
}

/** Sends a prompt for whatever is due now: the deposit first, then the balance. */
export async function requestPrompt(orderId: number, phoneInput: string, actorName: string): Promise<PromptResult> {
  const readiness = await checkMpesaReadiness();
  if (!readiness.configured) {
    return { sent: false, message: "M-Pesa prompts are not switched on yet. Please pay to the store Till instead." };
  }
  // Settle any earlier prompt first, so nobody is asked to pay for something they already paid.
  await checkOrderPrompts(orderId);

  const token = crypto.randomBytes(24).toString("hex");
  const started = await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const phone = normalizePhone(phoneInput || order.customerPhone, { required: true });
    if (order.status === "cancelled") throw new ApiError(400, "This order was cancelled.");
    const { dueNow, purpose } = moneyDue(order);
    if (dueNow <= 0) throw new ApiError(400, "This order is already paid in full.");

    const recent = await tx
      .select({ status: payments.status, phone: payments.phone, createdAt: payments.createdAt })
      .from(payments)
      .where(
        and(
          eq(payments.orderId, orderId),
          eq(payments.method, "mpesa"),
          gt(payments.createdAt, new Date(Date.now() - 3600_000))
        )
      );
    const live = recent.find((r) => r.status === "pending" && Date.now() - r.createdAt.getTime() < PROMPT_WINDOW_MS);
    if (live) {
      throw new ApiError(409, `A prompt was already sent to ${live.phone}. Answer it, or wait a few minutes to send another.`);
    }
    if (recent.length >= MAX_PROMPTS_PER_HOUR) {
      throw new ApiError(429, "Too many prompts for this order in the last hour. Please pay to the store Till or try later.");
    }
    const row = await tx
      .insert(payments)
      .values({
        orderId,
        method: "mpesa",
        purpose,
        amount: dueNow,
        phone,
        status: "pending",
        callbackTokenHash: hashToken(token),
        resultDesc: "Waiting for the customer to enter their M-Pesa PIN",
      })
      .$returningId();
    const inserted = await tx.select().from(payments).where(eq(payments.id, row[0].id)).limit(1);
    await tx.update(orders).set({ paymentMethod: "mpesa" }).where(eq(orders.id, orderId));
    await recalcOrder(tx, order);
    return { payment: inserted[0], order };
  });

  const { payment, order } = started;
  const push = await sendStkPush({
    phone: payment.phone,
    amount: payment.amount,
    reference: order.orderNumber,
    description: payment.purpose === "deposit" ? "Deposit" : "Balance",
    callbackToken: token,
  });
  await logAudit({
    actorName,
    action: `payment.prompt_${push.outcome}`,
    entity: "order",
    entityId: orderId,
    details: { phone: payment.phone, amount: payment.amount, message: push.message },
  });

  if (push.outcome === "rejected") {
    await failPrompt(payment.id, push.message, false);
    return { sent: false, message: `${push.message} Your order is saved. Try again or pay to the store Till.` };
  }
  if (push.outcome === "unknown") {
    return {
      sent: false,
      message: `${push.message} If a prompt appears on ${payment.phone}, you can still pay it. Otherwise wait 3 minutes and try again.`,
    };
  }
  await db
    .update(payments)
    .set({ checkoutRequestId: push.checkoutRequestId, merchantRequestId: push.merchantRequestId, updatedAt: new Date() })
    .where(eq(payments.id, payment.id));
  return { sent: true, message: `Check ${payment.phone} and enter your M-Pesa PIN to pay ${kes(payment.amount)}.` };
}

/** Marks a prompt paid exactly once, even if Safaricom reports it twice or after a timeout. */
export async function settlePrompt(paymentId: number, receiptInput = "") {
  const receipt = cleanCode(receiptInput);
  await db.transaction(async (tx) => {
    const found = await tx.select({ orderId: payments.orderId }).from(payments).where(eq(payments.id, paymentId)).limit(1);
    if (!found[0]) return;
    const before = await lockOrder(tx, found[0].orderId);
    const payment = (await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1))[0];

    if (payment.status === "completed") {
      // A status check has no receipt number, so fill it in when the callback brings one.
      if (receipt && !payment.reference) {
        await tx.update(payments).set({ reference: receipt, updatedAt: new Date() }).where(eq(payments.id, paymentId));
      }
      return;
    }
    if (await codeInUse(tx, receipt, paymentId)) {
      await tx
        .update(payments)
        .set({ status: "cancelled", resultDesc: `Already recorded by the store as ${receipt}`, updatedAt: new Date() })
        .where(eq(payments.id, paymentId));
      await recalcOrder(tx, before);
      return;
    }
    await tx
      .update(payments)
      .set({ status: "completed", reference: receipt, resultDesc: "Paid by M-Pesa prompt", confirmedByName: "M-Pesa", updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
    const after = await recalcOrder(tx, before);
    await announceMoney(tx, before, after, payment.amount, receipt);
    await logAudit(
      {
        actorName: "M-Pesa",
        action: "payment.completed",
        entity: "order",
        entityId: before.id,
        details: { paymentId, amount: payment.amount, receipt },
      },
      tx
    );
  });
}

export async function failPrompt(paymentId: number, reason: string, tellCustomer = true) {
  await db.transaction(async (tx) => {
    const found = await tx.select({ orderId: payments.orderId }).from(payments).where(eq(payments.id, paymentId)).limit(1);
    if (!found[0]) return;
    const order = await lockOrder(tx, found[0].orderId);
    const changed = await tx
      .update(payments)
      .set({ status: "failed", resultDesc: reason, updatedAt: new Date() })
      .where(and(eq(payments.id, paymentId), eq(payments.status, "pending")));
    if (changed[0].affectedRows === 0) return;
    const after = await recalcOrder(tx, order);
    if (tellCustomer && after.status !== "cancelled") {
      await notify(
        {
          userId: order.customerId,
          title: `M-Pesa payment not completed: ${order.orderNumber}`,
          body: `${reason} Open the order to try again.`,
          type: "payment",
          orderId: order.id,
        },
        tx
      );
    }
  });
}

/** Asks Safaricom about one waiting prompt, at most once every 10 seconds however many people are looking. */
async function checkPrompt(paymentId: number) {
  const claimed = await db
    .update(payments)
    .set({ lastCheckedAt: new Date() })
    .where(
      and(
        eq(payments.id, paymentId),
        eq(payments.status, "pending"),
        eq(payments.method, "mpesa"),
        or(isNull(payments.lastCheckedAt), lt(payments.lastCheckedAt, new Date(Date.now() - 10_000)))
      )
    );
  if (claimed[0].affectedRows === 0) return;
  const claimedRows = await db.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
  const payment = claimedRows[0];
  if (!payment) return;
  const age = Date.now() - payment.createdAt.getTime();
  if (payment.checkoutRequestId) {
    const answer = await queryStkPush(payment.checkoutRequestId);
    if (answer.state === "paid") return settlePrompt(payment.id);
    if (answer.state === "failed") return failPrompt(payment.id, answer.message);
  }
  if (age > GIVE_UP_MS) await failPrompt(payment.id, "Safaricom never confirmed this prompt.", false);
}

export async function checkOrderPrompts(orderId: number) {
  const rows = await db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.method, "mpesa"), eq(payments.status, "pending")))
    .orderBy(asc(payments.id));
  for (const r of rows) await checkPrompt(r.id);
}

/** Runs every minute on the server, so a payment is recorded even if Safaricom's message is lost. */
export async function checkWaitingPrompts() {
  const now = Date.now();
  const rows = await db
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.method, "mpesa"),
        eq(payments.status, "pending"),
        lt(payments.createdAt, new Date(now - 45_000)),
        // Recent prompts every run, older ones every 10 minutes.
        or(
          isNull(payments.lastCheckedAt),
          gt(payments.createdAt, new Date(now - 10 * 60_000)),
          lt(payments.lastCheckedAt, new Date(now - 10 * 60_000))
        )
      )
    )
    .orderBy(asc(payments.id))
    .limit(25);
  for (const r of rows) await checkPrompt(r.id);
  return rows.length;
}

// ---------------------------------------------------------------- Till codes and refunds

export interface Actor {
  id: number;
  name: string;
}

export async function submitTillCode(orderId: number, codeInput: unknown, actor: Actor) {
  const code = cleanCode(codeInput);
  if (!/^[A-Z0-9]{6,20}$/.test(code)) {
    throw new ApiError(400, "Enter the M-Pesa code from your SMS, for example SJK4K8M2XZ.");
  }
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status === "cancelled") throw new ApiError(400, "This order was cancelled.");
    const { dueNow, purpose } = moneyDue(order);
    if (dueNow <= 0) throw new ApiError(400, "This order is already paid in full.");
    const waiting = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.orderId, orderId), eq(payments.method, "till"), eq(payments.status, "pending")))
      .limit(1);
    if (await codeInUse(tx, code, waiting[0]?.id)) {
      throw new ApiError(400, "That M-Pesa code has already been used. Check the code in your SMS.");
    }
    const values = { amount: dueNow, purpose, reference: code, resultDesc: "Waiting for the store to check this code", updatedAt: new Date() };
    if (waiting[0]) await tx.update(payments).set(values).where(eq(payments.id, waiting[0].id));
    else await tx.insert(payments).values({ orderId, method: "till", phone: order.customerPhone, status: "pending", ...values });
    await tx.update(orders).set({ paymentMethod: "till" }).where(eq(orders.id, orderId));
    await recalcOrder(tx, order);
    await notifyStoreTeam(
      {
        title: `Check Till code for ${order.orderNumber}`,
        body: `${code} for ${kes(dueNow)}. Find it in your M-Pesa messages before confirming.`,
        type: "payment",
        orderId,
      },
      tx
    );
    await logAudit({ actorId: actor.id, actorName: actor.name, action: "payment.code_submitted", entity: "order", entityId: orderId, details: { code } }, tx);
  });
}

async function pendingTillPayment(tx: DbOrTx, orderId: number, paymentId: number) {
  const rows = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.orderId, orderId), eq(payments.method, "till"), eq(payments.status, "pending")))
    .limit(1);
  if (!rows[0]) throw new ApiError(400, "That code has already been dealt with. Refresh the page.");
  return rows[0];
}

function checkAmount(amount: number, order: Order) {
  const { balanceDue } = moneyDue(order);
  if (!Number.isInteger(amount) || amount < 1) throw new ApiError(400, "Enter the amount received in whole shillings.");
  if (amount > balanceDue) throw new ApiError(400, `Only ${kes(balanceDue)} is still owed on this order.`);
}

export async function confirmTillCode(orderId: number, paymentId: number, amountInput: number | null, actor: Actor) {
  await db.transaction(async (tx) => {
    const before = await lockOrder(tx, orderId);
    const payment = await pendingTillPayment(tx, orderId, paymentId);
    const amount = amountInput ?? payment.amount;
    checkAmount(amount, before);
    await tx
      .update(payments)
      .set({ status: "completed", amount, resultDesc: "Code checked by the store", confirmedByName: actor.name, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
    const after = await recalcOrder(tx, before);
    await announceMoney(tx, before, after, amount, payment.reference);
    await logAudit({ actorId: actor.id, actorName: actor.name, action: "payment.code_confirmed", entity: "order", entityId: orderId, details: { code: payment.reference, amount } }, tx);
  });
}

export async function rejectTillCode(orderId: number, paymentId: number, actor: Actor) {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const payment = await pendingTillPayment(tx, orderId, paymentId);
    await tx
      .update(payments)
      .set({ status: "failed", resultDesc: "The store could not find this code", confirmedByName: actor.name, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
    await recalcOrder(tx, order);
    await notify(
      {
        userId: order.customerId,
        title: `Code not found: ${order.orderNumber}`,
        body: `The store could not find ${payment.reference}. Check the code in your M-Pesa SMS and enter it again.`,
        type: "payment",
        orderId,
      },
      tx
    );
    await logAudit({ actorId: actor.id, actorName: actor.name, action: "payment.code_rejected", entity: "order", entityId: orderId, details: { code: payment.reference } }, tx);
  });
}

export async function recordManually(
  orderId: number,
  p: { amount: number; method: string; reference: unknown },
  actor: Actor
) {
  if (p.method !== "cash" && p.method !== "till") throw new ApiError(400, "Choose cash or Till.");
  if (p.method === "till" && !cleanCode(p.reference)) throw new ApiError(400, "Enter the M-Pesa code for a Till payment.");
  await checkOrderPrompts(orderId); // a prompt may have just been paid
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status === "cancelled") throw new ApiError(400, "This order was cancelled.");
    checkAmount(p.amount, order);
    await recordReceived(tx, order, {
      amount: p.amount,
      method: p.method as "cash" | "till",
      reference: String(p.reference ?? ""),
      note: "Recorded by the store",
      by: actor.name,
      byId: actor.id,
    });
  });
}

/** Records that the store has sent money back. It does not move any money itself. */
export async function recordRefund(orderId: number, reference: unknown, actor: Actor) {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    const amount = order.status === "cancelled" ? order.amountPaid : moneyDue(order).overpaid;
    if (amount <= 0) throw new ApiError(400, "There is nothing to refund on this order.");
    const code = cleanCode(reference);
    await tx.insert(payments).values({
      orderId,
      method: "till",
      purpose: "refund",
      amount: -amount,
      phone: order.customerPhone,
      status: "completed",
      reference: code,
      resultDesc: "Refund sent by the store",
      confirmedByName: actor.name,
    });
    await recalcOrder(tx, order);
    await notify(
      {
        userId: order.customerId,
        title: `Refund for ${order.orderNumber}`,
        body: `The store has recorded a refund of ${kes(amount)}${code ? ` (${code})` : ""}.`,
        type: "payment",
        orderId,
      },
      tx
    );
    await logAudit({ actorId: actor.id, actorName: actor.name, action: "payment.refund_recorded", entity: "order", entityId: orderId, details: { amount, code } }, tx);
  });
}
