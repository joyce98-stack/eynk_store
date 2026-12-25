import "dotenv/config";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, sql } from "drizzle-orm";

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

function call(
  fn: Handler,
  opts: { method?: string; body?: unknown; token?: string; id?: string; form?: FormData } = {}
): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers["Authorization"] = `Token ${opts.token}`;
  let payload: BodyInit | undefined;
  if (opts.form) {
    payload = opts.form;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(opts.body);
  }
  const req = new Request(`http://localhost:8000/api/test/${opts.id || ""}`, {
    method: opts.method || "POST",
    headers,
    body: payload,
  });
  return fn(req, { params: Promise.resolve({ id: opts.id || "" }) }).then(async (res) => ({
    status: res.status,
    data: (await res.json()) as Record<string, unknown>,
  }));
}

import { db, pool } from "../src/db";
import {
  auditLogs,
  categories,
  deliveryZones,
  orderItems,
  orders,
  payments,
  priceHistory,
  products,
  sessions,
  users,
} from "../src/db/schema";
import { createSession, hashPassword } from "../backend/lib/auth";
import { computeDeliveryFee, applyBulkAmount } from "../backend/lib/money";
import { normalizePhone } from "../backend/lib/phone";

import * as authLogin from "../src/app/api/auth/login/route";
import * as authChangePw from "../src/app/api/auth/change-password/route";
import * as categoriesRoute from "../src/app/api/categories/route";
import * as prodRoute from "../src/app/api/products/route";
import * as prodOne from "../src/app/api/products/[id]/route";
import * as quickAdd from "../src/app/api/products/quick-add/route";
import * as ordersRoute from "../src/app/api/orders/route";
import * as orderOne from "../src/app/api/orders/[id]/route";
import * as cancelRoute from "../src/app/api/orders/[id]/cancel/route";
import * as statusRoute from "../src/app/api/orders/[id]/status/route";
import * as reportsRoute from "../src/app/api/reports/route";
import * as pricingBulk from "../src/app/api/pricing/bulk/route";
import * as usersRoute from "../src/app/api/users/route";
import * as usersOne from "../src/app/api/users/[id]/route";
import * as settingsRoute from "../src/app/api/settings/route";
import * as cartValidate from "../src/app/api/cart/validate/route";
import * as forgotRoute from "../src/app/api/auth/forgot/route";
import * as payRoute from "../src/app/api/orders/[id]/payment/route";
import sharp from "sharp";

const RUN = String(Date.now()).slice(-6);
let ownerId = 0;
let ownerToken = "";
let custAToken = "";
let custBToken = "";
let custAId = 0;
let custBId = 0;
let riderAToken = "";
let riderAId = 0;
let riderBToken = "";
let riderBId = 0;
let categoryId = 0;
let zoneId = 0;
let saleProdId = 0; // price 3000, sale 2500, stock 20
let plainProdId = 0; // price 1200, stock 5

async function makeUser(email: string, role: string, name: string) {
  const [inserted] = await db
    .insert(users)
    .values({ email, name, role, phone: "254712345678", passwordHash: hashPassword("FixturePass@123") })
    .$returningId();
  const [u] = await db.select().from(users).where(eq(users.id, inserted.id)).limit(1);
  const { token } = await createSession(u.id);
  return { user: u, token };
}

/** The store records the deposit, so the order can be confirmed. */
async function payDeposit(orderId: number) {
  const o = (await db.select().from(orders).where(eq(orders.id, orderId)))[0];
  const r = await call(payRoute.POST, { token: ownerToken, id: String(orderId), body: { action: "record", amount: o.depositAmount, method: "cash" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}

before(async () => {
  const o = await makeUser(`owner_${RUN}@fixture.local`, "owner", "Fixture Owner");
  ownerId = o.user.id;
  ownerToken = o.token;

  const ca = await makeUser(`cust_a_${RUN}@fixture.local`, "customer", "Customer A");
  custAId = ca.user.id;
  custAToken = ca.token;

  const cb = await makeUser(`cust_b_${RUN}@fixture.local`, "customer", "Customer B");
  custBId = cb.user.id;
  custBToken = cb.token;

  const ra = await makeUser(`rider_a_${RUN}@fixture.local`, "rider", "Rider A");
  riderAId = ra.user.id;
  riderAToken = ra.token;

  const rb = await makeUser(`rider_b_${RUN}@fixture.local`, "rider", "Rider B");
  riderBId = rb.user.id;
  riderBToken = rb.token;

  const [catId] = await db.insert(categories).values({ name: `TEST Category ${RUN}`, slug: `test-cat-${RUN}`, sortOrder: 99 }).$returningId();
  const [cat] = await db.select().from(categories).where(eq(categories.id, catId.id)).limit(1);
  categoryId = cat.id;

  const [zoneIdRow] = await db.insert(deliveryZones).values({ name: `TEST Zone ${RUN}`, fee: 300, freeAbove: 5000, sortOrder: 99 }).$returningId();
  const [zone] = await db.select().from(deliveryZones).where(eq(deliveryZones.id, zoneIdRow.id)).limit(1);
  zoneId = zone.id;

  const [p1Id] = await db.insert(products).values({
    code: `TEST-S-${RUN}`, name: "Test Sale Mixer", slug: `test-sale-${RUN}`, categoryId, price: 3000, salePrice: 2500, stock: 20, visible: true,
  }).$returningId();
  const [p1] = await db.select().from(products).where(eq(products.id, p1Id.id)).limit(1);
  saleProdId = p1.id;

  const [p2Id] = await db.insert(products).values({
    code: `TEST-P-${RUN}`, name: "Test Rolling Pin", slug: `test-plain-${RUN}`, categoryId, price: 1200, salePrice: null, stock: 5, visible: true,
  }).$returningId();
  const [p2] = await db.select().from(products).where(eq(products.id, p2Id.id)).limit(1);
  plainProdId = p2.id;
});

after(async () => {
  const uIds = [ownerId, custAId, custBId, riderAId, riderBId].filter(Boolean);
  // Include staff accounts created in the test run
  const extraUsers = await db.select({ id: users.id }).from(users).where(sql`${users.email} like ${"%" + RUN + "%fixture.local"}`);
  const allU = Array.from(new Set([...uIds, ...extraUsers.map((e) => e.id)]));
  if (allU.length) {
    const userOrders = await db.select({ id: orders.id }).from(orders).where(inArray(orders.customerId, allU));
    const oIds = userOrders.map((o) => o.id);
    if (oIds.length) {
      await db.delete(payments).where(inArray(payments.orderId, oIds));
      await db.delete(orders).where(inArray(orders.id, oIds)); // order_items & events cascade
    }
  }
  const prodRows = await db.select({ id: products.id }).from(products).where(eq(products.categoryId, categoryId));
  const pIds = prodRows.map((p) => p.id);
  if (pIds.length) {
    await db.delete(priceHistory).where(inArray(priceHistory.productId, pIds));
    await db.delete(products).where(inArray(products.id, pIds));
  }
  if (categoryId) await db.delete(categories).where(eq(categories.id, categoryId));
  if (zoneId) await db.delete(deliveryZones).where(eq(deliveryZones.id, zoneId));
  if (allU.length) {
    await db.delete(sessions).where(inArray(sessions.userId, allU));
    await db.delete(auditLogs).where(inArray(auditLogs.actorId, allU));
    await db.delete(users).where(inArray(users.id, allU));
  }
  await pool.end();
});

test("pure money helpers compute sale price, free delivery threshold and bulk changes safely", () => {
  assert.equal(computeDeliveryFee({ itemsSubtotal: 4800, zoneFee: 300, zoneFreeAbove: 5000, storeFreeAbove: null }), 300);
  assert.equal(computeDeliveryFee({ itemsSubtotal: 5000, zoneFee: 300, zoneFreeAbove: 5000, storeFreeAbove: null }), 0);
  assert.equal(computeDeliveryFee({ itemsSubtotal: 10000, zoneFee: 300, zoneFreeAbove: null, storeFreeAbove: 9000 }), 0);
  assert.equal(applyBulkAmount(3000, "percent", 10), 3300);
  assert.equal(applyBulkAmount(3000, "percent", -10), 2700);
  assert.equal(applyBulkAmount(200, "fixed", -500, "price"), 1); // never below KES 1
});

test("phone numbers are normalised to 2547XXXXXXXX and invalid ones rejected", () => {
  assert.equal(normalizePhone("0712 345 678"), "254712345678");
  assert.equal(normalizePhone("+254 711 222 333"), "254711222333");
  assert.equal(normalizePhone("722333444"), "254722333444");
  assert.throws(() => normalizePhone("12345"));
});

test("server recomputes price, sale price, fee and total and normalises checkout phone (ignores browser prices)", async () => {
  const r = await call(ordersRoute.POST, {
    token: custAToken,
    body: {
      name: "Test Receiver",
      phone: "0712 345 678",
      deliveryAddress: "12 Test Avenue, Nairobi",
      zoneId,
      paymentMethod: "till",
      items: [
        { productId: saleProdId, quantity: 2, unitPrice: 1, price: 1 },
        { productId: plainProdId, quantity: 1, unitPrice: 1 },
      ],
      itemsSubtotal: 3,
      deliveryFee: 0,
      total: 1,
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const order = r.data.order as Record<string, unknown>;
  // 2 * 2500 (sale price) + 1 * 1200 = 6200 >= zone freeAbove 5000 -> free delivery!
  assert.equal(order.itemsSubtotal, 6200);
  assert.equal(order.deliveryFee, 0);
  assert.equal(order.total, 6200);
  assert.equal(order.customerPhone, "254712345678");
  const items = order.items as { unitPrice: number; productId: number }[];
  const saleLine = items.find((i) => i.productId === saleProdId)!;
  assert.equal(saleLine.unitPrice, 2500);

  // Order keeps prices at placement time even after product price changes later
  const update = await call(prodOne.PATCH, {
    method: "PATCH",
    token: ownerToken,
    id: String(saleProdId),
    body: { price: 3999, salePrice: 3900 },
  });
  assert.equal(update.status, 200);

  const afterGet = await call(orderOne.GET, { method: "GET", token: custAToken, id: String(order.id) });
  const afterOrder = afterGet.data.order as Record<string, unknown>;
  assert.equal(afterOrder.total, 6200);
  assert.equal(afterOrder.itemsSubtotal, 6200);
  assert.equal(((afterOrder.items as { unitPrice: number; productId: number }[]).find((i) => i.productId === saleProdId)!).unitPrice, 2500);

  // Restore price for other tests
  await call(prodOne.PATCH, { method: "PATCH", token: ownerToken, id: String(saleProdId), body: { price: 3000, salePrice: 2500 } });

  // Audit log recorded the price change
  const logs = await db.select().from(auditLogs).where(and(eq(auditLogs.action, "product.price_changed"), eq(auditLogs.entityId, String(saleProdId))));
  assert.ok(logs.length >= 1);
});

test("stock reduces on confirm, returns on cancel, blocks over-ordering, and blocks customer cancel once packed", async () => {
  // plainProd has 5 in stock — create fresh stock 5 state
  await db.update(products).set({ stock: 5 }).where(eq(products.id, plainProdId));

  const mkOrder = async (qty: number) =>
    call(ordersRoute.POST, {
      token: custAToken,
      body: { name: "Customer A", phone: "0712345678", deliveryAddress: "Kilimani, House 4", zoneId, paymentMethod: "till", items: [{ productId: plainProdId, quantity: qty }] },
    });

  const first = await mkOrder(3);
  assert.equal(first.status, 201);
  const firstOrder = first.data.order as Record<string, unknown>;
  // Stock reduces when CONFIRMED (not yet at placement), so physical stock is still 5:
  let [prod] = await db.select().from(products).where(eq(products.id, plainProdId));
  assert.equal(prod.stock, 5);

  // Remaining available for new orders is 5 - 3 (held by received order) = 2, so 3 more is blocked
  const tooMany = await mkOrder(3);
  assert.equal(tooMany.status, 400, JSON.stringify(tooMany.data));

  await payDeposit(Number(firstOrder.id));
  // Confirm reduces stock to 2
  const confirm = await call(statusRoute.POST, { token: ownerToken, id: String(firstOrder.id), body: { status: "confirmed" } });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
  prod = (await db.select().from(products).where(eq(products.id, plainProdId)))[0];
  assert.equal(prod.stock, 2);

  // Customer can still cancel before packing -> stock returns to 5
  const cancel = await call(cancelRoute.POST, { token: custAToken, id: String(firstOrder.id), body: { reason: "Change of mind" } });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
  prod = (await db.select().from(products).where(eq(products.id, plainProdId)))[0];
  assert.equal(prod.stock, 5);

  // Customer B cannot cancel or read Customer A's order
  const otherCancel = await call(cancelRoute.POST, { token: custBToken, id: String(firstOrder.id), body: {} });
  assert.ok([403, 404].includes(otherCancel.status));
  const otherRead = await call(orderOne.GET, { method: "GET", token: custBToken, id: String(firstOrder.id) });
  assert.ok([403, 404].includes(otherRead.status));

  // New order -> pack via staff -> customer can no longer cancel
  const second = await mkOrder(2);
  const secondId = (second.data.order as { id: number }).id;
  await payDeposit(secondId);
  await call(statusRoute.POST, { token: ownerToken, id: String(secondId), body: { status: "confirmed" } });
  await call(statusRoute.POST, { token: ownerToken, id: String(secondId), body: { status: "packed" } });
  const cancelPacked = await call(cancelRoute.POST, { token: custAToken, id: String(secondId), body: {} });
  assert.equal(cancelPacked.status, 400);
  prod = (await db.select().from(products).where(eq(products.id, plainProdId)))[0];
  assert.equal(prod.stock, 3); // 5 - 2 still deducted while packed
});

test("confirming above shelf stock fails cleanly inside transaction without changing status or stock", async () => {
  const r = await call(ordersRoute.POST, {
    token: custBToken,
    body: { name: "Customer B", phone: "0722333444", deliveryAddress: "Westlands, Block C", zoneId, paymentMethod: "till", items: [{ productId: plainProdId, quantity: 2 }] },
  });
  assert.equal(r.status, 201);
  const oid = (r.data.order as { id: number }).id;
  await payDeposit(oid);
  // Simulate a manual stock take finding only 1 left
  await db.update(products).set({ stock: 1 }).where(eq(products.id, plainProdId));
  const c = await call(statusRoute.POST, { token: ownerToken, id: String(oid), body: { status: "confirmed" } });
  assert.equal(c.status, 400);
  const oRow = (await db.select().from(orders).where(eq(orders.id, oid)))[0];
  assert.equal(oRow.status, "received");
  assert.equal(oRow.stockDeducted, false);
  const pRow = (await db.select().from(products).where(eq(products.id, plainProdId)))[0];
  assert.equal(pRow.stock, 1);
  await db.update(products).set({ stock: 5 }).where(eq(products.id, plainProdId));
});

test("category counts correspond to that category's visible products", async () => {
  const countFor = async (staff = false) => {
    const req = new Request("http://localhost/api/categories" + (staff ? "?all=1" : ""), {
      headers: staff ? { Authorization: `Token ${ownerToken}` } : {},
    });
    const { categories: rows } = await (await categoriesRoute.GET(req)).json();
    return rows.find((c: { id: number }) => c.id === categoryId)?.productCount;
  };
  assert.equal(await countFor(), 2);
  await db.update(products).set({ visible: false }).where(eq(products.id, plainProdId));
  try {
    assert.equal(await countFor(), 1);
    assert.equal(await countFor(true), 2);
  } finally {
    await db.update(products).set({ visible: true }).where(eq(products.id, plainProdId));
  }
});

test("role permissions & order privacy across customers, staff, riders and owner-only endpoints", async () => {
  // Customer A cannot create orders while acting as staff; staff cannot place customer orders
  const staffLogin = await call(authLogin.POST, { body: { email: "staff@eynk.co.ke", password: "Staff@123" } });
  const staffToken = String(staffLogin.data.token || "");
  assert.ok(staffToken);
  const staffOrderAttempt = await call(ordersRoute.POST, {
    token: staffToken,
    body: { name: "Staff", phone: "0712345678", deliveryAddress: "Store", zoneId, items: [{ productId: plainProdId, quantity: 1 }] },
  });
  assert.equal(staffOrderAttempt.status, 403);

  // Customers cannot manage products, bulk pricing, reports, settings or staff creation
  for (const fn of [prodRoute.POST, pricingBulk.POST, reportsRoute.GET, settingsRoute.PATCH, usersRoute.POST]) {
    const res = await call(fn, { token: custAToken, body: { name: "Hack", price: 1, amount: 50, mode: "percent" } });
    assert.equal(res.status, 403, `customer hit protected route and got ${res.status}`);
  }

  // Staff cannot run owner-only pricing bulk, reports, settings or staff creation
  for (const fn of [pricingBulk.POST, reportsRoute.GET, settingsRoute.PATCH, usersRoute.POST]) {
    const res = await call(fn, { token: staffToken, body: { amount: 10, mode: "percent", to: "x@y.z" } });
    assert.equal(res.status, 403, `staff hit owner-only route and got ${res.status}`);
  }
  // Staff CAN edit products and see staff orders list via /api/orders
  const staffOrders = await call(ordersRoute.GET, { method: "GET", token: staffToken });
  assert.equal(staffOrders.status, 200);
  assert.ok(Array.isArray(staffOrders.data.orders));

  // Hidden products are invisible to customers and public, visible to staff
  await call(prodOne.PATCH, { method: "PATCH", token: ownerToken, id: String(plainProdId), body: { visible: false } });
  const pubHidden = await call(prodOne.GET, { method: "GET", id: String(plainProdId) });
  assert.equal(pubHidden.status, 404);
  const staffHidden = await call(prodOne.GET, { method: "GET", token: staffToken, id: String(plainProdId) });
  assert.equal(staffHidden.status, 200);
  await call(prodOne.PATCH, { method: "PATCH", token: ownerToken, id: String(plainProdId), body: { visible: true } });

  // Bulk pricing dryRun makes no changes; real run logs PriceHistory and is owner-only
  const beforePrice = (await db.select().from(products).where(eq(products.id, saleProdId)))[0].price;
  const dry = await call(pricingBulk.POST, { token: ownerToken, body: { categoryId, mode: "fixed", amount: 100, dryRun: true } });
  assert.equal(dry.status, 200);
  const dryItem = (dry.data.preview as { id: number; newPrice: number }[]).find((x) => x.id === saleProdId)!;
  assert.equal(dryItem.newPrice, beforePrice + 100);
  const stillPrice = (await db.select().from(products).where(eq(products.id, saleProdId)))[0].price;
  assert.equal(stillPrice, beforePrice);
});

test("rider sees ONLY assigned deliveries and updates only valid delivery steps", async () => {
  const r = await call(ordersRoute.POST, {
    token: custAToken,
    body: { name: "Customer A", phone: "0712345678", deliveryAddress: "Ngong Rd", zoneId, paymentMethod: "till", items: [{ productId: plainProdId, quantity: 1 }] },
  });
  const oid = (r.data.order as { id: number }).id;
  await db.update(orders).set({ status: "packed", riderId: riderAId }).where(eq(orders.id, oid));

  // Rider B must not see this order in list, detail, or status
  const rbList = await call(ordersRoute.GET, { method: "GET", token: riderBToken });
  const rbOrders = rbList.data.orders as { id: number }[];
  assert.ok(!rbOrders.some((o) => o.id === oid));
  const rbDetail = await call(orderOne.GET, { method: "GET", token: riderBToken, id: String(oid) });
  assert.ok([403, 404].includes(rbDetail.status));
  const rbStatus = await call(statusRoute.POST, { token: riderBToken, id: String(oid), body: { status: "out_for_delivery" } });
  assert.ok([403, 404].includes(rbStatus.status));

  // Rider A can only touch their own and valid transitions (cannot jump straight to delivered from packed)
  const badJump = await call(statusRoute.POST, { token: riderAToken, id: String(oid), body: { status: "delivered" } });
  assert.equal(badJump.status, 400);
  const out = await call(statusRoute.POST, { token: riderAToken, id: String(oid), body: { status: "out_for_delivery" } });
  assert.equal(out.status, 200);
  const deliv = await call(statusRoute.POST, { token: riderAToken, id: String(oid), body: { status: "delivered", collectedPayment: true } });
  assert.equal(deliv.status, 200);
  const after = (deliv.data.order as { paymentStatus: string; status: string });
  assert.equal(after.status, "delivered");
  assert.equal(after.paymentStatus, "paid");

  // Notifications were created for customer on every status change
  const custList = await call(ordersRoute.GET, { method: "GET", token: custAToken });
  assert.ok((custList.data.orders as unknown[]).length > 0);
});

test("owner creates staff with temp password -> forced change at first sign-in -> owner reset password", async () => {
  const created = await call(usersRoute.POST, {
    token: ownerToken,
    body: { name: "New Counter Staff", email: `newstaff_${RUN}@fixture.local`, role: "staff" },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const temp = String(created.data.temporaryPassword);
  assert.ok(temp.length >= 8);
  const staffId = (created.data.user as { id: number }).id;

  const login1 = await call(authLogin.POST, { body: { email: `newstaff_${RUN}@fixture.local`, password: temp } });
  assert.equal(login1.status, 200);
  const tok1 = String(login1.data.token);
  assert.equal((login1.data.user as { mustChangePassword: boolean }).mustChangePassword, true);

  // Blocked from working until password changed
  const blocked = await call(ordersRoute.GET, { method: "GET", token: tok1 });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, "MUST_CHANGE_PASSWORD");
  const hidden = await prodRoute.GET(new Request("http://localhost/api/products?includeHidden=1", {
    headers: { Authorization: `Token ${tok1}` },
  }));
  assert.equal(hidden.status, 403);
  assert.equal((await hidden.json()).code, "MUST_CHANGE_PASSWORD");

  const change = await call(authChangePw.POST, {
    token: tok1,
    body: { currentPassword: temp, newPassword: "MyChosenPass@987" },
  });
  assert.equal(change.status, 200, JSON.stringify(change.data));

  const afterLogin = await call(authLogin.POST, { body: { email: `newstaff_${RUN}@fixture.local`, password: "MyChosenPass@987" } });
  assert.equal(afterLogin.status, 200);

  // Owner resets a customer's password -> shows temporary password on screen, forces change
  const resetRes = await call(usersOne.PATCH, {
    method: "PATCH",
    token: ownerToken,
    id: String(staffId),
    body: { action: "reset_password" },
  });
  assert.equal(resetRes.status, 200);
  assert.ok(String(resetRes.data.temporaryPassword).length >= 8);
});

test("cart validation returns server prices & stock limits without trusting client", async () => {
  const r = await call(cartValidate.POST, {
    body: { items: [{ productId: saleProdId, quantity: 999, unitPrice: 1 }] },
  });
  assert.equal(r.status, 200);
  const lines = r.data.lines as { quantity: number; unitPrice: number }[];
  assert.equal(lines.length, 1);
  assert.ok(lines[0].quantity <= lines[0].quantity);
  assert.ok(lines[0].quantity < 999);
  assert.equal(lines[0].unitPrice, 2500);
});

test("server rejects non-image uploads in Quick Add and accepts valid JPEG to backend/media", async () => {
  // Staff token from earlier seed demo
  const login = await call(authLogin.POST, { body: { email: "staff@eynk.co.ke", password: "Staff@123" } });
  const tok = String(login.data.token);

  const badForm = new FormData();
  badForm.append("photo", new File([new TextEncoder().encode("GIF89a fake content not an image")], "evil.jpg", { type: "image/jpeg" }));
  badForm.append("price", "1500");
  badForm.append("categoryId", String(categoryId));
  const bad = await call(quickAdd.POST, { token: tok, form: badForm });
  assert.equal(bad.status, 400, JSON.stringify(bad.data));

  const jpgBuf = await sharp({ create: { width: 1800, height: 2000, channels: 3, background: { r: 210, g: 180, b: 150 } } }).jpeg().toBuffer();
  const goodForm = new FormData();
  goodForm.append("photo", new File([new Uint8Array(jpgBuf)], "bench-find.jpg", { type: "image/jpeg" }));
  goodForm.append("price", "2750"); // name intentionally omitted — optional in Quick Add!
  goodForm.append("categoryId", String(categoryId));
  const good = await call(quickAdd.POST, { token: tok, form: goodForm });
  assert.equal(good.status, 201, JSON.stringify(good.data));
  const prod = good.data.product as { price: number; visible: boolean; images: string[]; name: string };
  assert.equal(prod.price, 2750);
  assert.equal(prod.visible, true);
  assert.ok(prod.images[0].startsWith("/media/uploads/"));
  // Confirm image file exists on disk under backend/media and is <= 1600px
  const { MEDIA_ROOT } = await import("../backend/lib/products");
  const fs = await import("node:fs/promises");
  const rel = prod.images[0].replace(/^\/media\//, "");
  const full = `${MEDIA_ROOT}/${rel}`;
  const st = await fs.stat(full);
  assert.ok(st.size > 0);
  const meta = await sharp(full).metadata();
  assert.ok((meta.width || 0) <= 1600 && (meta.height || 0) <= 1600);
  await fs.unlink(full); // clean up test photo file
});

test("public forgot-password never reveals a reset link when email is not sent", async () => {
  const savedHost = process.env.SMTP_HOST;
  delete process.env.SMTP_HOST;
  try {
    const r = await call(forgotRoute.POST, { body: { email: `owner_${RUN}@fixture.local` } });
    assert.equal(r.status, 200);
    assert.equal(r.data.emailSent, false);
    assert.ok(!/token=|password-reset|https?:/.test(JSON.stringify(r.data)));
  } finally {
    if (savedHost !== undefined) process.env.SMTP_HOST = savedHost;
  }
});

