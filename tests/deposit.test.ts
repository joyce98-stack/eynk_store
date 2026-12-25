import "dotenv/config";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../src/db";
import { auditLogs, categories, deliveryZones, notifications, orders, payments, products, storeSettings, users } from "../src/db/schema";
import { createSession, hashPassword } from "../backend/lib/auth";
import { computeDeposit, moneyDue } from "../backend/lib/money";
import { checkWaitingPrompts } from "../backend/lib/payments";
import * as ordersRoute from "../src/app/api/orders/route";
import * as orderOne from "../src/app/api/orders/[id]/route";
import * as statusRoute from "../src/app/api/orders/[id]/status/route";
import * as cancelRoute from "../src/app/api/orders/[id]/cancel/route";
import * as promptRoute from "../src/app/api/orders/[id]/mpesa/route";
import * as payRoute from "../src/app/api/orders/[id]/payment/route";
import * as noticeRoute from "../src/app/api/pay-notice/[token]/route";
import { callbackBody, startFakeDaraja } from "./fake-daraja";

type Data = Record<string, unknown>;
type OrderData = { id: number; total: number; depositAmount: number; amountPaid: number; paymentStatus: string; status: string; payments: Data[] };
const RUN = String(Date.now()).slice(-7);
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
let daraja: Awaited<ReturnType<typeof startFakeDaraja>>;
let productId = 0;
let zoneId = 0;
let categoryId = 0;
let savedPercent = 50;

async function call(fn: unknown, who: string, id: number | "", body?: unknown, method = "POST") {
  const req = new Request("http://localhost/api", {
    method,
    headers: { "Content-Type": "application/json", ...(who ? { Authorization: `Token ${tokens[who]}` } : {}) },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const res = await (fn as (r: Request, c: unknown) => Promise<Response>)(req, { params: Promise.resolve({ id: String(id) }) });
  return { status: res.status, data: (await res.json()) as Data };
}

async function place(paymentMethod = "mpesa", quantity = 1) {
  const r = await call(ordersRoute.POST, "alice", "", {
    name: "Alice", phone: "0712345678", deliveryAddress: "12 Test Road", zoneId, paymentMethod, mpesaPhone: "0722000111",
    items: [{ productId, quantity }], depositAmount: 1, total: 1,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { order: r.data.order as OrderData, stk: r.data.stk as { sent: boolean; message: string } | null };
}

const load = async (id: number) => (await call(orderOne.GET, "owner", id, undefined, "GET")).data.order as OrderData;
const lastPush = () => daraja.pushes[daraja.pushes.length - 1];

async function notice(push: Record<string, string | number>, body: unknown, token = String(push.CallBackURL).split("/").pop()) {
  const res = await noticeRoute.POST(
    new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ token: String(token) }) }
  );
  assert.equal(res.status, 200);
}

/** Pretend time has passed, so the 10 second and 3 minute limits do not slow the tests down. */
async function age(orderId: number, minutes: number) {
  await db.update(payments).set({ createdAt: new Date(Date.now() - minutes * 60_000), lastCheckedAt: null }).where(eq(payments.orderId, orderId));
}

before(async () => {
  daraja = await startFakeDaraja();
  Object.assign(process.env, {
    MPESA_BASE_URL: daraja.url, MPESA_ENV: "sandbox", MPESA_TRANSACTION_TYPE: "CustomerPayBillOnline", MPESA_SHORT_CODE: "174379",
    MPESA_CONSUMER_KEY: "k", MPESA_CONSUMER_SECRET: "s", MPESA_PASSKEY: "p", MPESA_CALLBACK_URL: "https://shop.example",
  });
  await db.insert(storeSettings).values({ id: 1 }).onDuplicateKeyUpdate({ set: { id: 1 } });
  const [s] = await db.select().from(storeSettings).where(eq(storeSettings.id, 1)).limit(1);
  savedPercent = s.depositPercent;
  await db.update(storeSettings).set({ depositPercent: 50 });
  for (const [key, role] of [["owner", "owner"], ["staff", "staff"], ["alice", "customer"], ["bob", "customer"], ["rider", "rider"]]) {
    const [uId] = await db.insert(users).values({ name: key, email: `${key}_${RUN}@deposit.local`, role, passwordHash: hashPassword("Fixture@123") }).$returningId();
    const [u] = await db.select().from(users).where(eq(users.id, uId.id)).limit(1);
    ids[key] = u.id;
    tokens[key] = (await createSession(u.id)).token;
  }
  const [category] = await db.insert(categories).values({ name: `D ${RUN}`, slug: `d-${RUN}` }).$returningId();
  categoryId = category.id;
  const [zone] = await db.insert(deliveryZones).values({ name: `D ${RUN}`, fee: 250 }).$returningId();
  zoneId = zone.id;
  const [product] = await db.insert(products).values({ code: `D-${RUN}`, name: "Deposit Kettle", slug: `d-${RUN}`, categoryId, price: 3001, stock: 500 }).$returningId();
  productId = product.id;
});

after(async () => {
  await db.update(storeSettings).set({ depositPercent: savedPercent });
  const all = Object.values(ids);
  await db.delete(orders).where(inArray(orders.customerId, all));
  await db.delete(products).where(eq(products.id, productId));
  await db.delete(categories).where(eq(categories.id, categoryId));
  await db.delete(deliveryZones).where(eq(deliveryZones.id, zoneId));
  await db.delete(auditLogs).where(inArray(auditLogs.actorId, all));
  await db.delete(notifications).where(inArray(notifications.userId, all));
  await db.delete(users).where(inArray(users.id, all));
  await daraja.close();
  await pool.end();
});

test("deposit is half the total, rounded up, and the balance is the rest", () => {
  assert.equal(computeDeposit(3000, 50), 1500);
  assert.equal(computeDeposit(3251, 50), 1626);
  assert.equal(computeDeposit(1, 50), 1);
  assert.equal(computeDeposit(3251, 0), 0);
  assert.equal(computeDeposit(3251, 100), 3251);
  assert.deepEqual(moneyDue({ total: 3251, depositAmount: 1626, amountPaid: 1626 }), {
    depositDue: 0, balanceDue: 1625, dueNow: 1625, purpose: "balance", overpaid: 0,
  });
});

test("ordering prompts the chosen phone for the deposit, and the order runs through to delivery", async () => {
  const { order, stk } = await place();
  assert.equal(order.total, 3251); // 3001 + 250 delivery, whatever the browser said
  assert.equal(order.depositAmount, 1626);
  assert.equal(stk?.sent, true);
  const push = lastPush();
  assert.equal(push.Amount, 1626);
  assert.equal(push.PhoneNumber, "254722000111");
  assert.equal(push.PartyB, "174379");
  assert.match(String(push.AccountReference), /^[A-Za-z0-9]{1,12}$/);
  assert.match(String(push.CallBackURL), /^https:\/\/shop\.example\/api\/pay-notice\/[a-f0-9]{48}$/);
  assert.doesNotMatch(String(push.CallBackURL), /mpesa|safaricom/i);

  const early = await call(statusRoute.POST, "owner", order.id, { status: "confirmed" });
  assert.equal(early.status, 400);
  assert.match(String(early.data.error), /deposit/);

  await notice(push, callbackBody(push, 0, "SLK111AAA1"));
  await notice(push, callbackBody(push, 0, "SLK111AAA1")); // Safaricom sometimes repeats itself
  let now = await load(order.id);
  assert.equal(now.amountPaid, 1626);
  assert.equal(now.paymentStatus, "deposit_paid");

  for (const status of ["confirmed", "packed", "out_for_delivery"]) {
    assert.equal((await call(statusRoute.POST, "owner", order.id, { status })).status, 200);
  }
  await db.update(orders).set({ riderId: ids.rider }).where(eq(orders.id, order.id));
  assert.equal((await call(statusRoute.POST, "rider", order.id, { status: "delivered" })).status, 400);
  const done = await call(statusRoute.POST, "rider", order.id, { status: "delivered", collectedPayment: true });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  now = await load(order.id);
  assert.equal(now.amountPaid, 3251);
  assert.equal(now.paymentStatus, "paid");
  assert.deepEqual(now.payments.map((p) => [p.method, p.amount]), [["mpesa", 1626], ["cash", 1625]]);
});

test("pay on delivery is refused while a deposit is required, and allowed at 0%", async () => {
  const body = { name: "Alice", phone: "0712345678", deliveryAddress: "12 Test Road", zoneId, paymentMethod: "cod", items: [{ productId, quantity: 1 }] };
  assert.equal((await call(ordersRoute.POST, "alice", "", body)).status, 400);
  await db.update(storeSettings).set({ depositPercent: 0 });
  try {
    const r = await call(ordersRoute.POST, "alice", "", body);
    assert.equal(r.status, 201);
    const id = (r.data.order as OrderData).id;
    assert.equal((await call(statusRoute.POST, "owner", id, { status: "confirmed" })).status, 200);
  } finally {
    await db.update(storeSettings).set({ depositPercent: 50 });
  }
});

test("a forged, wrong-amount or guessed payment message changes nothing", async () => {
  const { order } = await place();
  const push = lastPush();
  await notice(push, callbackBody(push, 0, "FAKE000001"), "a".repeat(48));
  await notice(push, callbackBody(push, 0, "FAKE000002", 1));
  await notice(push, callbackBody({ CheckoutRequestID: "other", Amount: push.Amount }, 0, "FAKE000003"));
  assert.equal((await load(order.id)).amountPaid, 0);
  const seen = await call(orderOne.GET, "alice", order.id, undefined, "GET");
  assert.ok(!JSON.stringify(seen.data).includes("allbackToken"));
});

test("'still processing' is not a failure, and a lost message is recovered", async () => {
  const { order } = await place();
  const push = lastPush();
  await call(promptRoute.PATCH, "alice", order.id, {}, "PATCH");
  assert.equal((await load(order.id)).paymentStatus, "pending");

  const before = daraja.queryCount();
  await call(promptRoute.PATCH, "alice", order.id, {}, "PATCH");
  assert.equal(daraja.queryCount(), before, "Safaricom should not be asked again within 10 seconds");

  daraja.setResult(push.CheckoutRequestID, 0);
  await age(order.id, 2);
  await checkWaitingPrompts();
  let now = await load(order.id);
  assert.equal(now.paymentStatus, "deposit_paid");
  await notice(push, callbackBody(push, 0, "SLKLATE001"));
  now = await load(order.id);
  assert.equal(now.amountPaid, 1626);
  assert.equal(now.payments[0].reference, "SLKLATE001");
});

test("a cancelled prompt can be sent again, and paying the older prompt late still counts", async () => {
  const { order } = await place();
  const first = lastPush();
  assert.equal((await call(promptRoute.POST, "alice", order.id, { phone: "0722000111" })).status, 409);

  await notice(first, callbackBody(first, 1032));
  assert.equal((await load(order.id)).paymentStatus, "unpaid");
  const again = await call(promptRoute.POST, "alice", order.id, { phone: "0733000222" });
  assert.equal((again.data.stk as { sent: boolean }).sent, true);
  const second = lastPush();
  assert.notEqual(first.CheckoutRequestID, second.CheckoutRequestID);

  await notice(first, callbackBody(first, 0, "SLKFIRST01"));
  assert.equal((await load(order.id)).amountPaid, 1626);
  await notice(second, callbackBody(second, 0, "SLKSECOND1"));
  const both = await load(order.id);
  assert.equal(both.amountPaid, 3252); // KES 1 too much, and visible to the store
  assert.equal(moneyDue(both).overpaid, 1);
});

test("two clicks at once send only one prompt", async () => {
  const { order } = await place("till");
  const before = daraja.pushes.length;
  const both = await Promise.all([1, 2].map(() => call(promptRoute.POST, "alice", order.id, { phone: "0722000111" })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(daraja.pushes.length, before + 1);
});

test("if Safaricom refuses the prompt the order is kept and the reason is shown", async () => {
  daraja.rejectNext("Bad Request - Invalid PhoneNumber");
  const { order, stk } = await place();
  assert.equal(stk?.sent, false);
  assert.match(String(stk?.message), /Invalid PhoneNumber/);
  assert.equal((await load(order.id)).paymentStatus, "unpaid");
});

test("a Till uses the store number to sign in and the Till number to receive money", async () => {
  Object.assign(process.env, { MPESA_TRANSACTION_TYPE: "CustomerBuyGoodsOnline", MPESA_SHORT_CODE: "600111", MPESA_TILL_NUMBER: "5551234" });
  try {
    await place();
    const push = lastPush();
    assert.equal(push.TransactionType, "CustomerBuyGoodsOnline");
    assert.equal(push.BusinessShortCode, "600111");
    assert.equal(push.PartyB, "5551234");
  } finally {
    Object.assign(process.env, { MPESA_TRANSACTION_TYPE: "CustomerPayBillOnline", MPESA_SHORT_CODE: "174379" });
  }
});

test("Till codes are checked by the store, cannot be reused, and customers cannot approve their own", async () => {
  const a = (await place("till")).order;
  const b = (await place("till")).order;
  const code = `T${RUN}AA`;
  assert.equal((await call(payRoute.POST, "bob", a.id, { action: "submit_reference", reference: code })).status, 404);
  assert.equal((await call(payRoute.POST, "alice", a.id, { action: "submit_reference", reference: code })).status, 200);
  assert.equal((await call(payRoute.POST, "alice", b.id, { action: "submit_reference", reference: code.toLowerCase() })).status, 400);
  let now = await load(a.id);
  assert.equal(now.amountPaid, 0);
  const paymentId = now.payments[0].id;
  assert.equal((await call(payRoute.POST, "alice", a.id, { action: "confirm_code", paymentId })).status, 403);
  assert.equal((await call(payRoute.POST, "alice", a.id, { action: "record", amount: 1626, method: "cash" })).status, 403);
  assert.equal((await call(payRoute.POST, "staff", b.id, { action: "confirm_code", paymentId })).status, 400);
  assert.equal((await call(payRoute.POST, "staff", a.id, { action: "confirm_code", paymentId })).status, 200);
  now = await load(a.id);
  assert.equal(now.paymentStatus, "deposit_paid");
  assert.equal((await call(payRoute.POST, "staff", a.id, { action: "record", amount: 99999, method: "cash" })).status, 400);
});

test("cancelling a paid order asks for a refund, and only the owner can record it", async () => {
  const { order } = await place();
  const push = lastPush();
  await notice(push, callbackBody(push, 0, `R${RUN}BB`));
  const cancelled = await call(cancelRoute.POST, "alice", order.id, {});
  assert.equal(cancelled.status, 200);
  assert.match(String(cancelled.data.refundWarning), /1,626/);
  assert.equal((await call(payRoute.POST, "staff", order.id, { action: "refund" })).status, 403);
  assert.equal((await call(payRoute.POST, "owner", order.id, { action: "refund", reference: `RF${RUN}` })).status, 200);
  assert.equal((await load(order.id)).amountPaid, 0);
  assert.equal((await call(payRoute.POST, "owner", order.id, { action: "refund" })).status, 400);
});

test("money paid after an order is cancelled is still recorded for refund", async () => {
  const { order } = await place();
  const push = lastPush();
  assert.equal((await call(cancelRoute.POST, "alice", order.id, {})).status, 200);
  await notice(push, callbackBody(push, 0, `L${RUN}CC`));
  const now = await load(order.id);
  assert.equal(now.status, "cancelled");
  assert.equal(now.amountPaid, 1626);
});
