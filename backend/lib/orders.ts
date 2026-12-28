import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { db } from "@/db";
import {
  categories,
  deliveryZones,
  orderEvents,
  orderItems,
  orders,
  payments,
  productImages,
  productVariants,
  products,
  promotions,
  users,
  type Order,
  type DeliveryZone,
} from "@/db/schema";
import { ApiError, statusLabel, toInt } from "./utils";
import { effectiveUnitPrice, computeDeliveryFee, calculateTotals, computeDeposit, moneyDue } from "./money";
import { normalizePhone } from "./phone";
import { getSettings } from "./settings";
import { getReservedMap } from "./products";
import { checkOrderPrompts, recalcOrder, recordReceived } from "./payments";
import type { SessionUser } from "./auth";
import { logAudit, notify, notifyStoreTeam, type DbOrTx } from "./audit";

type AnyDb = DbOrTx & {
  transaction?: unknown;
};

export interface CartLine {
  productId: number;
  variantId: number | null;
  variantName: string;
  code: string;
  name: string;
  image: string;
  categoryName: string;
  regularPrice: number;
  unitPrice: number;
  salePrice: number | null;
  requestedQuantity: number;
  quantity: number;
  lineTotal: number;
  stock: number;
  availableStock: number;
}

export interface CartSnapshot {
  lines: CartLine[];
  itemsSubtotal: number;
  warnings: string[];
  minimumOrder: number;
  minimumOrderMet: boolean;
}

/**
 * Builds a cart snapshot using ONLY database prices and stock.
 * `received` (unconfirmed) orders hold their quantities so two customers cannot buy the same last tin.
 */
export async function buildCartSnapshot(
  rawItems: unknown,
  options: { strict: boolean; tx?: DbOrTx; lockProducts?: boolean; excludeOrderId?: number }
): Promise<CartSnapshot> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(400, "Your cart is empty. Add at least one item before checking out.");
  }
  const quantities = new Map<string, { productId: number; variantId: number | null; quantity: number }>();
  for (const raw of rawItems as Record<string, unknown>[]) {
    const pid = toInt(raw?.productId ?? raw?.id);
    const rawVariant = raw?.variantId === undefined || raw?.variantId === null || raw?.variantId === "" ? null : toInt(raw.variantId);
    const qty = toInt(raw?.quantity ?? raw?.qty);
    if (!Number.isFinite(pid) || pid < 1 || !Number.isFinite(qty) || qty < 1 || qty > 999) {
      if (options.strict) throw new ApiError(400, "Each cart line needs a valid product and a quantity of at least 1.");
      continue;
    }
    if (rawVariant !== null && (!Number.isFinite(rawVariant) || rawVariant < 1)) {
      if (options.strict) throw new ApiError(400, "Choose a valid product option.");
      continue;
    }
    const key = `${pid}:${rawVariant ?? "base"}`;
    const entry = quantities.get(key) || { productId: pid, variantId: rawVariant, quantity: 0 };
    entry.quantity += qty;
    quantities.set(key, entry);
  }
  const ids = Array.from(new Set(Array.from(quantities.values(), (line) => line.productId))).sort((a, b) => a - b);
  const variantIds = Array.from(new Set(Array.from(quantities.values()).map((line) => line.variantId).filter((id): id is number => id !== null)));
  if (!ids.length) {
    if (options.strict) throw new ApiError(400, "Your cart has no valid items.");
    return { lines: [], itemsSubtotal: 0, warnings: ["Your cart is empty."], minimumOrder: 0, minimumOrderMet: true };
  }

  const settings = await getSettings();
  const conn = options.tx || db;

  // Lock product rows in deterministic ID order when placing an order (prevents oversell races).
  let pQuery = db.select().from(products).where(inArray(products.id, ids)).orderBy(asc(products.id)).$dynamic();
  if (options.lockProducts && options.tx) {
    pQuery = pQuery.for("update");
  }
  const prodRows = options.tx ? await options.tx.select().from(products).where(inArray(products.id, ids)).orderBy(asc(products.id)).for("update") : await pQuery;
  void conn;

  const catRows = await db
    .select({ id: categories.id, name: categories.name, active: categories.active })
    .from(categories)
    .where(inArray(categories.id, Array.from(new Set(prodRows.map((p) => p.categoryId)))));
  const catMap = new Map(catRows.map((c) => [c.id, c]));

  const imgRows = await db
    .select()
    .from(productImages)
    .where(inArray(productImages.productId, prodRows.map((p) => p.id)))
    .orderBy(asc(productImages.sortOrder), asc(productImages.id));
  const imgMap = new Map<number, string>();
  for (const im of imgRows) {
    if (!imgMap.has(im.productId)) imgMap.set(im.productId, im.path);
  }

  // Sum quantities held by unconfirmed (received) orders.
  const reservedConds: SQL[] = [inArray(orderItems.productId, ids), eq(orders.status, "received")];
  if (options.excludeOrderId) reservedConds.push(sql`${orders.id} <> ${options.excludeOrderId}`);
  const reservedRows = await db
    .select({
      productId: orderItems.productId,
      qty: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(...reservedConds))
    .groupBy(orderItems.productId);
  const reservedMap = new Map<number, number>();
  for (const r of reservedRows) {
    if (r.productId !== null) reservedMap.set(r.productId, Number(r.qty) || 0);
  }
  const variantRows = ids.length ? await db.select().from(productVariants).where(inArray(productVariants.productId, ids)) : [];
  const variantMap = new Map(variantRows.map((variant) => [variant.id, variant]));
  const variantReservedRows = variantIds.length ? await db.select({ variantId: orderItems.variantId, qty: sql<number>`coalesce(sum(${orderItems.quantity}), 0)` }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(and(inArray(orderItems.variantId, variantIds), eq(orders.status, "received"), ...(options.excludeOrderId ? [sql`${orders.id} <> ${options.excludeOrderId}`] : []))).groupBy(orderItems.variantId) : [];
  const variantReserved = new Map(variantReservedRows.filter((row) => row.variantId !== null).map((row) => [row.variantId as number, Number(row.qty) || 0]));
  void getReservedMap; // shared helper also available for catalogue pages

  const prodMap = new Map(prodRows.map((p) => [p.id, p]));
  const lines: CartLine[] = [];
  const warnings: string[] = [];

  const variantsByProduct = new Map<number, number>();
  for (const variant of variantRows) if (variant.active) variantsByProduct.set(variant.productId, (variantsByProduct.get(variant.productId) || 0) + 1);
  for (const request of quantities.values()) {
    const { productId: pid, variantId } = request;
    const requested = request.quantity;
    const p = prodMap.get(pid);
    const variant = variantId === null ? undefined : variantMap.get(variantId);
    const cat = p ? catMap.get(p.categoryId) : undefined;
    if (!p || !p.visible || (cat && !cat.active) || (variantId !== null && (!variant || !variant.active || variant.productId !== pid)) || (variantId === null && variantsByProduct.has(pid))) {
      const label = p ? p.name : `Item #${pid}`;
      if (options.strict) {
        throw new ApiError(400, `"${label}" is no longer available on the shelf. Please remove it from your cart.`);
      }
      warnings.push(`"${label}" is no longer on sale and was excluded from this total.`);
      continue;
    }
    const stock = variant ? variant.stock : p.stock;
    const available = Math.max(0, stock - (variant ? (variantReserved.get(variant.id) || 0) : (reservedMap.get(pid) || 0)));
    if (available <= 0) {
      if (options.strict) {
        throw new ApiError(400, `"${p.name}" is currently out of stock. Please adjust your cart.`);
      }
      warnings.push(`"${p.name}" is out of stock right now and was excluded from this total.`);
      continue;
    }
    const qty = options.strict ? requested : Math.min(requested, available);
    if (qty > available && options.strict) {
      throw new ApiError(
        400,
        `Only ${available} of "${p.name}" available right now (you requested ${qty}).`
      );
    }
    if (!options.strict && requested > available) {
      warnings.push(`"${p.name}" reduced from ${requested} to ${available} (only ${available} in stock).`);
    }
    const regularPrice = variant?.price ?? p.price;
    const unitPrice = variant?.price ?? effectiveUnitPrice(p.price, p.salePrice);
    lines.push({
      productId: p.id,
      variantId: variant?.id ?? null,
      variantName: variant?.name || "",
      code: p.code,
      name: p.name,
      image: imgMap.get(p.id) || "",
      categoryName: cat?.name || "",
      regularPrice,
      unitPrice,
      salePrice: variant?.price ? null : p.salePrice,
      requestedQuantity: requested,
      quantity: qty,
      lineTotal: unitPrice * qty,
      stock,
      availableStock: available,
    });
  }

  if (options.strict && lines.length === 0) {
    throw new ApiError(400, "None of the items in your cart are currently in stock.");
  }

  const itemsSubtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const minimumOrder = settings.minimumOrder || 0;
  const minimumOrderMet = itemsSubtotal >= minimumOrder;
  if (options.strict && !minimumOrderMet) {
    throw new ApiError(
      400,
      `Minimum order is KES ${minimumOrder.toLocaleString()}. Add KES ${(minimumOrder - itemsSubtotal).toLocaleString()} more to check out.`
    );
  }
  return { lines, itemsSubtotal, warnings, minimumOrder, minimumOrderMet };
}

export async function quoteCheckout(params: { items: unknown; zoneId?: number | string | null; strict?: boolean; promotionCode?: unknown }) {
  const snap = await buildCartSnapshot(params.items, { strict: Boolean(params.strict) });
  const settings = await getSettings();
  let zone: DeliveryZone | null = null;
  if (params.zoneId !== undefined && params.zoneId !== null && params.zoneId !== "") {
    const zid = toInt(params.zoneId);
    const rows = await db.select().from(deliveryZones).where(eq(deliveryZones.id, zid)).limit(1);
    zone = rows[0] || null;
    if (!zone || (!zone.active && params.strict)) {
      if (params.strict) throw new ApiError(400, "Please choose an active delivery area.");
      zone = null;
    }
  } else if (params.strict) {
    throw new ApiError(400, "Please choose your delivery area so we can calculate the delivery fee.");
  }

  const deliveryFee = zone
    ? computeDeliveryFee({
        itemsSubtotal: snap.itemsSubtotal,
        zoneFee: zone.fee,
        zoneFreeAbove: zone.freeAbove,
        storeFreeAbove: settings.freeDeliveryAbove,
      })
    : 0;
  const promotion = await quotePromotion(params.promotionCode, snap.lines);
  const totals = calculateTotals(snap.lines, deliveryFee);
  totals.total -= promotion.discountAmount;
  return {
    lines: snap.lines,
    warnings: snap.warnings,
    itemsSubtotal: snap.itemsSubtotal,
    promotionCode: promotion.code,
    promotionName: promotion.name,
    discountAmount: promotion.discountAmount,
    deliveryFee,
    total: totals.total,
    depositPercent: settings.depositPercent,
    depositAmount: computeDeposit(totals.total, settings.depositPercent),
    zone: zone
      ? { id: zone.id, name: zone.name, fee: zone.fee, freeAbove: zone.freeAbove, eta: zone.eta }
      : null,
    freeDeliveryApplied: Boolean(zone && zone.fee > 0 && deliveryFee === 0),
    minimumOrder: snap.minimumOrder,
    minimumOrderMet: snap.minimumOrderMet,
  };
}

async function quotePromotion(codeInput: unknown, lines: CartLine[]) {
  const code = String(codeInput || "").trim().toUpperCase();
  if (!code) return { code: "", name: "", discountAmount: 0 };
  const now = new Date();
  const row = (await db.select().from(promotions).where(eq(promotions.code, code)).limit(1))[0];
  if (!row || !row.active || (row.startsAt && row.startsAt > now) || (row.endsAt && row.endsAt < now)) throw new ApiError(400, "That promotion code is not active.");
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  if (subtotal < row.minimumSubtotal) throw new ApiError(400, `This code needs an item subtotal of at least KES ${row.minimumSubtotal.toLocaleString()}.`);
  const productIds: number[] = JSON.parse(row.productIds || "[]");
  let eligible = subtotal;
  if (row.kind === "bundle") {
    if (!productIds.length || !productIds.every((id) => lines.some((line) => line.productId === id))) throw new ApiError(400, "Add every bundle item to your cart to use this code.");
    eligible = lines.filter((line) => productIds.includes(line.productId)).reduce((sum, line) => sum + line.lineTotal, 0);
  }
  const discountAmount = Math.min(subtotal, row.kind === "fixed" ? row.amount : Math.floor(eligible * row.amount / 100));
  return { code: row.code, name: row.name, discountAmount };
}

export async function placeOrder(params: {
  user: SessionUser;
  body: Record<string, unknown>;
}) {
  const { user, body } = params;
  if (user.role !== "customer") {
    throw new ApiError(403, "Please sign in with a customer account to place an order.");
  }
  const customerName = String(body.name || user.name || "").trim();
  if (customerName.length < 2) throw new ApiError(400, "Please enter the receiver's full name.");
  const customerPhone = normalizePhone(String(body.phone || user.phone || ""), { required: true });
  const deliveryAddress = String(body.deliveryAddress || body.address || "").trim();
  if (deliveryAddress.length < 4) throw new ApiError(400, "Please enter the full delivery address (street, building or estate).");
  const zoneId = toInt(body.zoneId ?? body.areaId);
  if (!Number.isFinite(zoneId) || zoneId < 1) {
    throw new ApiError(400, "Please select your delivery area.");
  }
  const landmark = String(body.landmark || "").trim().slice(0, 300);
  const preferredDate = String(body.preferredDate || "").trim().slice(0, 30);
  const preferredTime = String(body.preferredTime || "").trim().slice(0, 60);
  const notes = String(body.notes || "").trim().slice(0, 1500);
  const settings = await getSettings();
  const paymentMethod = String(body.paymentMethod || "mpesa");
  const allowed = settings.depositPercent > 0 ? ["mpesa", "till"] : ["mpesa", "till", "cod"];
  if (!allowed.includes(paymentMethod)) {
    throw new ApiError(
      400,
      settings.depositPercent > 0
        ? `A ${settings.depositPercent}% deposit is needed to place an order. Choose the M-Pesa prompt or pay to the Till.`
        : "Choose the M-Pesa prompt, pay to the Till, or pay on delivery."
    );
  }
  if (paymentMethod === "mpesa") normalizePhone(String(body.mpesaPhone || customerPhone), { required: true });

  const orderId = await db.transaction(async (tx) => {
    // Re-read zone inside transaction
    const zRows = await tx.select().from(deliveryZones).where(eq(deliveryZones.id, zoneId)).limit(1);
    const zone = zRows[0];
    if (!zone || !zone.active) {
      throw new ApiError(400, "The selected delivery area is not available right now.");
    }
    const snap = await buildCartSnapshot(body.items, { strict: true, tx, lockProducts: true });
    const promotion = await quotePromotion(body.promotionCode, snap.lines);
    const deliveryFee = computeDeliveryFee({
      itemsSubtotal: snap.itemsSubtotal,
      zoneFee: zone.fee,
      zoneFreeAbove: zone.freeAbove,
      storeFreeAbove: settings.freeDeliveryAbove,
    });

    // Generate unique human-friendly order number, one order at a time.
    // MySQL's transaction and unique constraints protect the sequence when concurrent orders are submitted.
    const total = snap.itemsSubtotal + deliveryFee - promotion.discountAmount;
    const depositAmount = computeDeposit(total, settings.depositPercent);
    const cntRows = await tx.select({ c: sql<number>`count(*)` }).from(orders);
    let seq = (cntRows[0]?.c || 0) + 1001;
    let orderNumber = `EYNK-${seq}`;
    while (true) {
      const exists = await tx.select({ id: orders.id }).from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
      if (!exists.length) break;
      seq++;
      orderNumber = `EYNK-${seq}`;
    }

    const inserted = await tx
      .insert(orders)
      .values({
        orderNumber,
        customerId: user.id,
        customerName,
        customerPhone,
        customerEmail: user.email,
        deliveryAddress,
        zoneId: zone.id,
        zoneName: zone.name,
        landmark,
        preferredDate,
        preferredTime,
        notes,
        status: "received",
        paymentMethod,
        paymentStatus: "unpaid",
        itemsSubtotal: snap.itemsSubtotal,
        promotionCode: promotion.code,
        discountAmount: promotion.discountAmount,
        deliveryFee,
        total,
        depositAmount,
        stockDeducted: false,
      })
      .$returningId();
    const createdOrder = await tx.select().from(orders).where(eq(orders.id, inserted[0].id)).limit(1);
    const order = createdOrder[0];

    for (const l of snap.lines) {
      await tx.insert(orderItems).values({
        orderId: order.id,
        productId: l.productId,
        variantId: l.variantId,
        variantName: l.variantName,
        productCode: l.code,
        productName: l.name,
        imagePath: l.image,
        regularPrice: l.regularPrice,
        unitPrice: l.unitPrice, // price snapshot — never changes when store changes prices later
        quantity: l.quantity,
        lineTotal: l.lineTotal,
      });
    }

    await tx.insert(orderEvents).values({
      orderId: order.id,
      status: "received",
      note: depositAmount > 0 ? "Order placed, waiting for the deposit" : "Order placed and awaiting confirmation",
      actorId: user.id,
      actorName: customerName,
    });

    await notify({
      userId: user.id,
      title: `Order ${orderNumber} received`,
      body: depositAmount > 0
        ? `Pay the KES ${depositAmount.toLocaleString()} deposit so the store can confirm it. The rest is due on delivery.`
        : `We received your order of KES ${order.total.toLocaleString()}. We will notify you at every step.`,
      type: "order",
      orderId: order.id,
    }, tx);
    await notifyStoreTeam({
      title: `New order ${orderNumber}`,
      body: `${customerName} · ${zone.name} · KES ${order.total.toLocaleString()}${depositAmount > 0 ? ` · waiting for KES ${depositAmount.toLocaleString()} deposit` : ""}`,
      type: "order",
      orderId: order.id,
    }, tx);

    await logAudit({
      actorId: user.id,
      actorName: customerName,
      action: "order.created",
      entity: "order",
      entityId: order.id,
      details: {
        orderNumber,
        items: snap.lines.map((l) => ({ id: l.productId, qty: l.quantity, unitPrice: l.unitPrice })),
        itemsSubtotal: snap.itemsSubtotal,
        deliveryFee,
        total: order.total,
        depositAmount,
        paymentMethod,
      },
    }, tx);

    return order.id;
  });

  return db.select().from(orders).where(eq(orders.id, orderId)).limit(1).then((r) => r[0]);
}

export function canViewOrder(user: SessionUser, order: Pick<Order, "customerId" | "riderId">) {
  if (user.role === "owner" || user.role === "staff") return true;
  if (user.role === "rider") return order.riderId === user.id;
  return order.customerId === user.id;
}

export const STAFF_TRANSITIONS: Record<string, string[]> = {
  received: ["confirmed", "cancelled"],
  confirmed: ["packed", "cancelled"],
  packed: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
};

export const RIDER_TRANSITIONS: Record<string, string[]> = {
  received: [],
  confirmed: [],
  packed: ["out_for_delivery"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

export async function changeOrderStatus(params: {
  orderId: number;
  actor: SessionUser;
  nextStatus: string;
  note?: string;
  collectedPayment?: boolean;
  isCustomerCancel?: boolean;
}) {
  const { orderId, actor, nextStatus, note = "", collectedPayment = false } = params;
  const isStaff = actor.role === "owner" || actor.role === "staff";
  const isRider = actor.role === "rider";
  const isCustomer = actor.role === "customer";

  if (!["received", "confirmed", "packed", "out_for_delivery", "delivered", "cancelled"].includes(nextStatus)) {
    throw new ApiError(400, "Unknown order status.");
  }
  if (!isStaff && !isRider && !isCustomer) throw new ApiError(403, "Not allowed.");

  // If a balance prompt was just paid at the door, count it before asking for cash.
  if (nextStatus === "delivered") await checkOrderPrompts(orderId);

  const outcome = await db.transaction(async (tx) => {
    const rows = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1).for("update");
    const order = rows[0];
    if (!order) throw new ApiError(404, "Order not found.");

    if (isCustomer) {
      if (order.customerId !== actor.id) throw new ApiError(404, "Order not found.");
      if (nextStatus !== "cancelled") {
        throw new ApiError(403, "Customers can only cancel an order — status updates are done by the store.");
      }
      if (order.status !== "received" && order.status !== "confirmed") {
        throw new ApiError(400, "Orders can only be cancelled before they are packed.");
      }
    } else if (isRider) {
      if (order.riderId !== actor.id) throw new ApiError(404, "Order not found.");
      const allowed = RIDER_TRANSITIONS[order.status] || [];
      if (!allowed.includes(nextStatus)) {
        throw new ApiError(400, `Riders cannot move an order from “${statusLabel(order.status)}” to “${statusLabel(nextStatus)}”.`);
      }
    } else {
      const allowed = STAFF_TRANSITIONS[order.status] || [];
      if (!allowed.includes(nextStatus)) {
        throw new ApiError(400, `Cannot move order from “${statusLabel(order.status)}” to “${statusLabel(nextStatus)}”.`);
      }
    }

    const due = moneyDue(order);
    if (nextStatus === "confirmed" && due.depositDue > 0) {
      throw new ApiError(400, `The KES ${due.depositDue.toLocaleString()} deposit has not been paid yet, so this order cannot be confirmed.`);
    }
    if (nextStatus === "delivered" && due.balanceDue > 0 && !collectedPayment) {
      throw new ApiError(400, `KES ${due.balanceDue.toLocaleString()} is still owed. Collect it first, then record it on the order before marking it delivered.`);
    }

    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));

    // Stock reduces on confirmation; returns if cancelled after deduction. Row locks prevent oversell.
    if (nextStatus === "confirmed" && !order.stockDeducted) {
      const pids = items.filter((i) => !i.variantId).map((i) => i.productId).filter((x): x is number => x !== null).sort((a, b) => a - b);
      const pRows = pids.length ? await tx.select().from(products).where(inArray(products.id, pids)).orderBy(asc(products.id)).for("update") : [];
      const pMap = new Map(pRows.map((p) => [p.id, p]));
      const vMap = new Map<number, (typeof productVariants.$inferSelect)>();
      for (const variantId of new Set(items.map((item) => item.variantId).filter((value): value is number => value !== null))) {
        const variant = (await tx.select().from(productVariants).where(eq(productVariants.id, variantId)).for("update").limit(1))[0];
        if (variant) vMap.set(variantId, variant);
      }
      for (const item of items) {
        if (item.variantId) {
          const variant = vMap.get(item.variantId);
          if (!variant || variant.stock < item.quantity) throw new ApiError(400, `Not enough stock to confirm "${item.productName}"${item.variantName ? ` (${item.variantName})` : ""}.`);
        } else if (item.productId) {
          const prod = pMap.get(item.productId);
          if (!prod) throw new ApiError(400, `"${item.productName}" no longer exists.`);
          if (prod.stock < item.quantity) throw new ApiError(400, `Not enough stock to confirm "${item.productName}" — ${prod.stock} on the shelf, ${item.quantity} ordered. Adjust stock or cancel first.`);
        }
      }
      for (const item of items) {
        if (item.variantId) {
          await tx.update(productVariants).set({ stock: sql`${productVariants.stock} - ${item.quantity}` }).where(eq(productVariants.id, item.variantId));
          if (item.productId) await tx.update(products).set({ stock: sql`${products.stock} - ${item.quantity}`, updatedAt: new Date() }).where(eq(products.id, item.productId));
        }
        else if (item.productId) await tx.update(products).set({ stock: sql`${products.stock} - ${item.quantity}`, updatedAt: new Date() }).where(eq(products.id, item.productId));
      }
    }

    const stockDeducted =
      nextStatus === "confirmed" && !order.stockDeducted
        ? true
        : nextStatus === "cancelled"
          ? false
          : order.stockDeducted;

    if (nextStatus === "cancelled" && order.stockDeducted) {
      for (const item of items) {
        if (!item.productId) continue;
        if (item.variantId) {
          await tx.update(productVariants).set({ stock: sql`${productVariants.stock} + ${item.quantity}` }).where(eq(productVariants.id, item.variantId));
          if (item.productId) await tx.update(products).set({ stock: sql`${products.stock} + ${item.quantity}`, updatedAt: new Date() }).where(eq(products.id, item.productId));
          continue;
        }
        await tx
          .update(products)
          .set({ stock: sql`${products.stock} + ${item.quantity}`, updatedAt: new Date() })
          .where(eq(products.id, item.productId));
      }
    }

    await tx
      .update(orders)
      .set({
        status: nextStatus,
        stockDeducted,
        staffNotes: note && isStaff ? (order.staffNotes ? `${order.staffNotes}\n${note}` : note) : order.staffNotes,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
    const updated = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1);

    await tx.insert(orderEvents).values({
      orderId: order.id,
      status: nextStatus,
      note: note || (nextStatus === "cancelled" ? "Order cancelled" : `Marked ${statusLabel(nextStatus)}`),
      actorId: actor.id,
      actorName: actor.name,
    });

    // Payment handling on cancellation / delivery
    if (nextStatus === "cancelled") {
      // Till codes are dropped, but a live M-Pesa prompt can still be paid, so it stays open to be recorded and refunded.
      await tx
        .update(payments)
        .set({ status: "cancelled", resultDesc: "Order cancelled", updatedAt: new Date() })
        .where(and(eq(payments.orderId, order.id), eq(payments.status, "pending"), eq(payments.method, "till")));
      await recalcOrder(tx, updated[0]);
    }

    if (nextStatus === "delivered" && due.balanceDue > 0 && !isCustomer) {
      await recordReceived(tx, updated[0], {
        amount: due.balanceDue,
        method: "cash",
        note: "Collected on delivery",
        by: actor.name,
        byId: actor.id,
      });
    }

    const eventLabel = statusLabel(nextStatus);
    await notify({
      userId: order.customerId,
      title: `${order.orderNumber} — ${eventLabel}`,
      body:
        nextStatus === "cancelled"
          ? `Your order was cancelled${note ? `: ${note}` : "."}`
          : `Your order is now ${eventLabel.toLowerCase()}${nextStatus === "out_for_delivery" ? " and on its way to you" : ""}.`,
      type: "order",
      orderId: order.id,
    }, tx);

    if (isCustomer && nextStatus === "cancelled") {
      await notifyStoreTeam({
        title: `${order.orderNumber} cancelled by customer`,
        body: `${order.customerName} cancelled before packing.${order.amountPaid > 0 ? ` Refund KES ${order.amountPaid.toLocaleString()}.` : ""}`,
        type: "order",
        orderId: order.id,
      }, tx);
    }

    if (order.riderId && (nextStatus === "packed" || nextStatus === "out_for_delivery")) {
      await notify({
        userId: order.riderId,
        title: `${order.orderNumber} — delivery update`,
        body: `${order.zoneName} · ${order.customerName} (${order.customerPhone}) is now ${eventLabel}.`,
        type: "delivery",
        orderId: order.id,
      }, tx);
    }

    await logAudit({
      actorId: actor.id,
      actorName: actor.name,
      action: nextStatus === "cancelled" ? "order.cancelled" : "order.status_changed",
      entity: "order",
      entityId: order.id,
      details: { from: order.status, to: nextStatus, note, stockReturned: nextStatus === "cancelled" && order.stockDeducted },
    }, tx);

    const refundWarning =
      nextStatus === "cancelled" && order.amountPaid > 0
        ? isCustomer
          ? `You had paid KES ${order.amountPaid.toLocaleString()}. The store has been told and will contact you about a refund.`
          : `The customer had paid KES ${order.amountPaid.toLocaleString()}. Please refund it, then record the refund.`
        : null;

    return { order: updated[0], refundWarning };
  });

  return outcome;
}

export async function listOrdersFor(user: SessionUser, filters: {
  status?: string;
  zoneId?: string;
  from?: string;
  to?: string;
  q?: string;
  riderId?: string;
  limit?: number;
}) {
  const conds: SQL[] = [];
  if (user.role === "customer") conds.push(eq(orders.customerId, user.id));
  else if (user.role === "rider") conds.push(eq(orders.riderId, user.id));

  if (filters.status && filters.status !== "all") {
    conds.push(eq(orders.status, filters.status));
  }
  if (filters.zoneId && filters.zoneId !== "all") {
    const zid = toInt(filters.zoneId);
    if (Number.isFinite(zid)) conds.push(eq(orders.zoneId, zid));
  }
  if (filters.riderId && filters.riderId !== "all") {
    const rid = toInt(filters.riderId);
    if (Number.isFinite(rid)) conds.push(eq(orders.riderId, rid));
  }
  if (filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)) {
    conds.push(gte(orders.createdAt, new Date(`${filters.from}T00:00:00+03:00`)));
  }
  if (filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to)) {
    conds.push(lte(orders.createdAt, new Date(`${filters.to}T23:59:59+03:00`)));
  }
  if (filters.q && filters.q.trim()) {
    const t = `%${filters.q.trim().toLowerCase()}%`;
    conds.push(
      sql`(lower(${orders.orderNumber}) like ${t} or lower(${orders.customerName}) like ${t} or ${orders.customerPhone} like ${t})`
    );
  }

  const riderUsers = alias(users, "rider_users");
  const rows = await db
    .select({ order: orders, riderName: riderUsers.name })
    .from(orders)
    .leftJoin(riderUsers, eq(riderUsers.id, orders.riderId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(orders.id))
    .limit(Math.min(filters.limit || 200, 500));

  return attachOrderChildren(rows.map((r) => ({ ...r.order, riderName: r.riderName })), false);
}

export async function getOrderDetail(orderId: number) {
  const riderUsers = alias(users, "rider_users");
  const rows = await db
    .select({ order: orders, riderName: riderUsers.name })
    .from(orders)
    .leftJoin(riderUsers, eq(riderUsers.id, orders.riderId))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!rows[0]) return null;
  const list = await attachOrderChildren([{ ...rows[0].order, riderName: rows[0].riderName }], true);
  return list[0] || null;
}

async function attachOrderChildren(
  orderList: (Order & { riderName?: string | null })[],
  includeAllEvents: boolean
) {
  if (!orderList.length) return [];
  const ids = orderList.map((o) => o.id);
  const [itemRows, payRows, evRows] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, ids)).orderBy(asc(orderItems.id)),
    db.select().from(payments).where(inArray(payments.orderId, ids)).orderBy(asc(payments.id)),
    db.select().from(orderEvents).where(inArray(orderEvents.orderId, ids)).orderBy(asc(orderEvents.id)),
  ]);
  return orderList.map((o) => {
    const items = itemRows.filter((i) => i.orderId === o.id);
    const orderPayments = payRows
      .filter((p) => p.orderId === o.id)
      .map(({ callbackTokenHash: _secret, ...p }) => ({ ...p, ageSeconds: Math.round((Date.now() - p.createdAt.getTime()) / 1000) }));
    const events = evRows.filter((e) => e.orderId === o.id);
    return {
      ...o,
      items,
      payments: orderPayments,
      events: includeAllEvents ? events : events.slice(-3),
      itemCount: items.reduce((s, i) => s + i.quantity, 0),
      canCustomerCancel: o.status === "received" || o.status === "confirmed",
    };
  });
}
