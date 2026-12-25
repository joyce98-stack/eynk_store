import { DEMO_ACCOUNTS } from "./demo";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  deliveryZones,
  orderEvents,
  orders,
  payments,
  priceHistory,
  productImages,
  products,
  storeSettings,
  users,
} from "./seed-imports";
import { hashPassword, generateTempPassword } from "@/lib/auth";
import { changeOrderStatus, placeOrder } from "@/lib/orders";
import { lockOrder, recordReceived, submitTillCode } from "@/lib/payments";
import type { SessionUser } from "@/lib/auth";
import { logAudit, notify } from "@/lib/audit";
import { toPublicUser } from "@/lib/auth";

export async function seedDemo() {
  const existingOwner = await db.select().from(users).where(eq(users.email, "owner@eynk.co.ke")).limit(1);
  if (existingOwner.length) {
    return { seeded: false, message: "Demo accounts already exist (owner@eynk.co.ke). Skipping to avoid duplicate data." };
  }

  // Store settings
  await db
    .insert(storeSettings)
    .values({
      id: 1,
      storeName: "EYNK Store",
      phone: "0712 345 678",
      whatsapp: "254712345678",
      tillNumber: "5123456",
      location: "Ngong Road, Nairobi, Kenya",
      openingHours: "Mon–Sat, 8:30am – 6:00pm",
      minimumOrder: 500,
      freeDeliveryAbove: 15000,
      lowStockThreshold: 5,
      currency: "KES",
    })
    .onDuplicateKeyUpdate({
      set: {
        phone: "0712 345 678",
        whatsapp: "254712345678",
        location: "Ngong Road, Nairobi, Kenya",
        openingHours: "Mon–Sat, 8:30am – 6:00pm",
        minimumOrder: 500,
        freeDeliveryAbove: 15000,
        tillNumber: "5123456",
        storeName: "EYNK Store",
      },
    });

  const pw = (p: string) => hashPassword(p);
  const peopleIds = await db
    .insert(users)
    .values([
      { name: "Wanjiku Kamau", email: "owner@eynk.co.ke", phone: "254722111222", passwordHash: pw(DEMO_ACCOUNTS[0].password), role: "owner" },
      { name: "Brian Otieno", email: "staff@eynk.co.ke", phone: "254733222333", passwordHash: pw(DEMO_ACCOUNTS[1].password), role: "staff" },
      { name: "Kevin Mwangi", email: "rider@eynk.co.ke", phone: "254744333444", passwordHash: pw(DEMO_ACCOUNTS[2].password), role: "rider" },
      { name: "Musa Ali", email: "musa@eynk.co.ke", phone: "254755444555", passwordHash: pw(DEMO_ACCOUNTS[2].password), role: "rider" },
      { name: "Amina Yusuf", email: "amina@example.com", phone: "254701234567", passwordHash: pw(DEMO_ACCOUNTS[3].password), role: "customer" },
      { name: "Grace Njeri", email: "grace@example.com", phone: "254711987654", passwordHash: pw(DEMO_ACCOUNTS[3].password), role: "customer" },
    ])
    .$returningId();
  const people = await db.select().from(users).where(inArray(users.id, peopleIds.map((u) => u.id))).orderBy(users.id);
  const [owner, staff, rider, rider2, amina, grace] = people;

  const catIds = await db
    .insert(categories)
    .values([
      { name: "Kitchen electronics", slug: "kitchen-electronics", description: "Kettles, blenders, toasters, microwaves, mixers and scales.", note: "boil · blend · toast", sortOrder: 1 },
      { name: "Cookware", slug: "cookware", description: "Pots, pans and sets for gas, electric and everyday cooking.", note: "fry · simmer · steam", sortOrder: 2 },
      { name: "Knives & utensils", slug: "knives-and-utensils", description: "Knives, boards and hand tools for daily prep.", note: "chop · stir · whisk", sortOrder: 3 },
      { name: "Dining & serving", slug: "dining-and-serving", description: "Plates, bowls and serving pieces for the table.", note: "plate · pour · serve", sortOrder: 4 },
      { name: "Storage & organisation", slug: "storage-and-organisation", description: "Jars and containers that keep dry goods fresh and in order.", note: "seal · stack · store", sortOrder: 5 },
      { name: "Bakeware", slug: "bakeware", description: "Tins, trays, mats and decorating tools.", note: "line · bake · cool", sortOrder: 6 },
    ])
    .$returningId();
  const cats = await db.select().from(categories).where(inArray(categories.id, catIds.map((c) => c.id))).orderBy(categories.id);
  const [cElec, cCook, cKnife, cDine, cStore, cBake] = cats;

  const zoneIds = await db
    .insert(deliveryZones)
    .values([
      { name: "Store pickup — Ngong Road", fee: 0, freeAbove: null, eta: "Same day during opening hours", sortOrder: 0 },
      { name: "Nairobi CBD & Upperhill", fee: 200, freeAbove: 8000, eta: "Same day (order before 2pm)", sortOrder: 1 },
      { name: "Kilimani, Kileleshwa & Lavington", fee: 250, freeAbove: 8000, eta: "Same day", sortOrder: 2 },
      { name: "Westlands, Parklands & Gigiri", fee: 300, freeAbove: 10000, eta: "Same day", sortOrder: 3 },
      { name: "Karen, Rongai & Ngong", fee: 400, freeAbove: 12000, eta: "Same or next day", sortOrder: 4 },
      { name: "Upcountry courier (Mombasa, Kisumu, Nakuru, Eldoret)", fee: 650, freeAbove: 25000, eta: "1–3 working days via courier", sortOrder: 5 },
    ])
    .$returningId();
  const zones = await db.select().from(deliveryZones).where(inArray(deliveryZones.id, zoneIds.map((z) => z.id))).orderBy(deliveryZones.id);

  const prodDefs = [
    { code: "EYNK-0101", name: "1.7L Electric Kettle", categoryId: cElec.id, price: 3200, salePrice: null, stock: 24, featured: true, description: "Cordless electric kettle on a lift-off base, with a 1.7-litre capacity.", images: ["/media/products/electric-kettle.jpg"] },
    { code: "EYNK-0102", name: "Stainless Steel Cookware Set", categoryId: cCook.id, price: 12800, salePrice: 11500, stock: 16, featured: true, description: "Stainless steel pots in graduated sizes, each with a matching lid and riveted side handles.", images: ["/media/products/cookware-set.jpg", "/media/products/cookware-set-2.jpg"] },
    { code: "EYNK-0103", name: "Countertop Blender with Jar", categoryId: cElec.id, price: 6500, salePrice: 5900, stock: 12, featured: true, description: "Jug blender for smoothies, soups and sauces, with a separate grinding jar for spices.", images: ["/media/products/blender.jpg"] },
    { code: "EYNK-0104", name: "Chef's Knife Set with Board", categoryId: cKnife.id, price: 8900, salePrice: null, stock: 10, featured: true, description: "Kitchen knives for chopping, carving and paring, shown with a wooden cutting board.", images: ["/media/products/knife-set.jpg"] },
    { code: "EYNK-0105", name: "Heritage 6L Stand Mixer", categoryId: cElec.id, price: 48500, salePrice: 44900, stock: 8, featured: true, description: "6-litre tilt-head stand mixer with stainless bowl, flat beater, dough hook and wire whisk.", images: ["/media/products/stand-mixer.jpg"] },
    { code: "EYNK-0106", name: "White Ceramic Dinner Set", categoryId: cDine.id, price: 6800, salePrice: null, stock: 14, featured: true, description: "Plain white plates and bowls that stack neatly and suit everyday meals or guests.", images: ["/media/products/dinner-set.jpg"] },
    { code: "EYNK-0107", name: "Two-Slice Toaster", categoryId: cElec.id, price: 4500, salePrice: null, stock: 18, featured: true, description: "Wide-slot toaster with browning control and a slide-out crumb tray.", images: ["/media/products/toaster.jpg"] },
    { code: "EYNK-0108", name: "Airtight Storage Jar Set", categoryId: cStore.id, price: 3600, salePrice: 3100, stock: 20, featured: true, description: "Clear jars and containers with sealing lids for flour, rice, pasta and spices.", images: ["/media/products/storage-jars.jpg"] },
    { code: "EYNK-0109", name: "Countertop Microwave", categoryId: cElec.id, price: 14500, salePrice: 13200, stock: 7, featured: false, description: "Compact microwave with simple dial controls for reheating, defrosting and quick cooking.", images: ["/media/products/microwave.jpg"] },
    { code: "EYNK-0110", name: "Non-Stick Frying Pan", categoryId: cCook.id, price: 2400, salePrice: null, stock: 25, featured: false, description: "Everyday non-stick frying pan for eggs, chapati and quick frying.", images: ["/media/products/frying-pan.jpg"] },
    { code: "EYNK-0111", name: "Digital Kitchen Scale", categoryId: cElec.id, price: 3800, salePrice: 3400, stock: 15, featured: false, description: "Digital scale with tare function, steel platform and clear display.", images: ["/media/products/kitchen-scale.jpg"] },
    { code: "EYNK-0112", name: "Whisk & Spatula Trio", categoryId: cKnife.id, price: 2200, salePrice: null, stock: 30, featured: false, description: "Stainless balloon whisk, angled spatula and silicone spatula.", images: ["/media/products/whisk-spatula.jpg"] },
    { code: "EYNK-0113", name: "Round Cake Tin Set (6, 8 & 10 in)", categoryId: cBake.id, price: 3200, salePrice: 2850, stock: 26, featured: false, description: "Three straight-sided aluminium cake tins in 6, 8 and 10 inch sizes.", images: ["/media/products/cake-tins.jpg"] },
    { code: "EYNK-0114", name: "12-Cup Muffin Tray", categoryId: cBake.id, price: 1850, salePrice: null, stock: 3, featured: false, description: "Non-stick 12-cup muffin tray, supplied with paper cups.", images: ["/media/products/muffin-tray.jpg"] },
    { code: "EYNK-0115", name: "Beechwood Rolling Pin", categoryId: cBake.id, price: 1650, salePrice: null, stock: 18, featured: false, description: "Tapered beechwood rolling pin for chapati, pastry and pasta.", images: ["/media/products/rolling-pin.jpg"] },
    { code: "EYNK-0116", name: "Springform Pan 9in", categoryId: cBake.id, price: 2900, salePrice: null, stock: 10, featured: false, description: "Nine-inch springform pan with side latch and removable base.", images: ["/media/products/springform-pan.jpg"] },
    { code: "EYNK-0117", name: "Piping & Nozzle Set", categoryId: cBake.id, price: 2450, salePrice: null, stock: 12, featured: false, description: "Stainless nozzles with reusable piping bags and coupler.", images: ["/media/products/piping-set.jpg"] },
    { code: "EYNK-0118", name: "Silicone Baking Mats, Set of 3", categoryId: cBake.id, price: 1950, salePrice: null, stock: 22, featured: false, description: "Reusable non-stick silicone mats with measuring guides.", images: ["/media/products/silicone-mats.jpg"] },
  ];

  const savedProducts = [];
  for (const p of prodDefs) {
    const { images, ...rest } = p;
    const insertedIds = await db.insert(products).values({
      ...rest,
      slug: p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      description: p.description,
      visible: true,
      createdById: owner.id,
    }).$returningId();
    const inserted = await db.select().from(products).where(eq(products.id, insertedIds[0].id)).limit(1);
    savedProducts.push(inserted[0]);
    await db.insert(productImages).values(images.map((path, i) => ({ productId: inserted[0].id, path, sortOrder: i, alt: p.name })));
    await db.insert(priceHistory).values({
      productId: inserted[0].id,
      oldPrice: 0,
      newPrice: p.price,
      newSalePrice: p.salePrice,
      note: "Opening shelf price",
      changedById: owner.id,
      changedByName: owner.name,
    });
  }

  const toSession = (u: typeof users.$inferSelect): SessionUser => toPublicUser(u);
  const customerA = toSession(amina);
  const customerB = toSession(grace);
  const ownerS = toSession(owner);
  const staffS = toSession(staff);

  async function demoOrder(opts: {
    customer: SessionUser;
    lines: { productId: number; quantity: number }[];
    zoneId: number;
    paymentMethod: "till" | "mpesa";
    path: string[];
    daysAgo: number;
    name: string;
    phone: string;
    address: string;
    landmark: string;
    note?: string;
    riderId?: number | null;
    pay?: "none" | "code" | "deposit" | "full";
  }) {
    const created = await placeOrder({
      user: opts.customer,
      body: {
        name: opts.name,
        phone: opts.phone,
        deliveryAddress: opts.address,
        zoneId: opts.zoneId,
        landmark: opts.landmark,
        preferredDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
        preferredTime: "10:00 – 13:00",
        notes: opts.note || "Please call on arrival.",
        paymentMethod: opts.paymentMethod,
        items: opts.lines,
      },
    });

    const code = `SLK${String(7100000 + created.id * 137)}`;
    if (opts.pay === "code") await submitTillCode(created.id, code, opts.customer);
    if (opts.pay === "deposit" || opts.pay === "full") {
      await db.transaction(async (tx) => {
        const order = await lockOrder(tx, created.id);
        await recordReceived(tx, order, {
          amount: opts.pay === "full" ? order.total : order.depositAmount,
          method: opts.paymentMethod,
          reference: code,
          note: opts.paymentMethod === "mpesa" ? "Paid by M-Pesa prompt" : "Code checked by the store",
          by: opts.paymentMethod === "mpesa" ? "M-Pesa" : staff.name,
        });
      });
    }

    for (const target of opts.path) {
      const useCustomerActor = target === "cancelled" && opts.path.length === 1;
      await changeOrderStatus({
        orderId: created.id,
        actor: useCustomerActor ? opts.customer : staffS,
        nextStatus: target,
        collectedPayment: target === "delivered",
        note: target === "cancelled" ? "Customer changed event plans" : "",
      });
    }

    if (opts.riderId) {
      await db.update(orders).set({ riderId: opts.riderId, assignedAt: new Date() }).where(eq(orders.id, created.id));
      const assignedOrder = (await db.select().from(orders).where(eq(orders.id, created.id)))[0];
      await notify({
        userId: opts.riderId,
        title: `Delivery assigned: ${assignedOrder.orderNumber}`,
        body: `${assignedOrder.zoneName} · ${opts.name} (${opts.phone})`,
        type: "delivery",
        orderId: assignedOrder.id,
      });
    }

    // Backdate demo orders so sales-by-day/week/month charts have natural rhythm.
    const stamp = new Date(Date.now() - opts.daysAgo * 86400000 + 3 * 3600000);
    await db.update(orders).set({ createdAt: stamp, updatedAt: stamp }).where(eq(orders.id, created.id));
    await db.update(orderEvents).set({ createdAt: stamp }).where(eq(orderEvents.orderId, created.id));
    await db.update(payments).set({ createdAt: stamp }).where(eq(payments.orderId, created.id));
    return created;
  }

  const [pKettle, pPots, pBlender, pKnives, pMix, pPlates, pToaster, pJars, pMicrowave, pPan, pScale, pWhisk, , pMuff] = savedProducts.map((p) => p.id);

  // Every status represented — and stock consistent because real domain functions ran.
  await demoOrder({
    customer: customerA, lines: [{ productId: pKnives, quantity: 1 }, { productId: pJars, quantity: 2 }], zoneId: zones[2].id,
    paymentMethod: "mpesa", path: [], daysAgo: 0, name: "Amina Yusuf", phone: "254701234567",
    address: "Kindaruma Road, Blue Pearl Apartments, Flat 4B", landmark: "Opposite Kilimani Primary gate", note: "Blue ribbon boxes if available — gift for my sister.",
  });
  await demoOrder({
    customer: customerB, lines: [{ productId: pPlates, quantity: 1 }], zoneId: zones[3].id,
    paymentMethod: "till", pay: "code", path: [], daysAgo: 0, name: "Grace Njeri", phone: "254711987654",
    address: "Woodvale Grove, Parklands 2nd Ave, House 12", landmark: "Near City Park market back gate",
  });
  await demoOrder({
    customer: customerA, lines: [{ productId: pPots, quantity: 2 }, { productId: pToaster, quantity: 1 }], zoneId: zones[2].id,
    paymentMethod: "till", path: ["confirmed"], daysAgo: 1, name: "Amina Yusuf", phone: "254701234567",
    address: "Kindaruma Road, Blue Pearl Apartments, Flat 4B", landmark: "Opposite Kilimani Primary gate", pay: "deposit",
  });
  await demoOrder({
    customer: customerB, lines: [{ productId: pScale, quantity: 1 }, { productId: pWhisk, quantity: 1 }], zoneId: zones[1].id,
    paymentMethod: "mpesa", path: ["confirmed"], daysAgo: 1, name: "Grace Njeri", phone: "254711987654",
    address: "Mama Ngina Street, Jadala Place, Office 3", landmark: "5th floor, lift on the left", pay: "deposit",
  });
  await demoOrder({
    customer: customerA, lines: [{ productId: pMuff, quantity: 2 }, { productId: pKettle, quantity: 1 }], zoneId: zones[3].id,
    paymentMethod: "mpesa", pay: "deposit", path: ["confirmed", "packed"], daysAgo: 1, name: "Amina Yusuf", phone: "254701234567",
    address: "Riverside Drive, Cedar Court 9", landmark: "Burgundy house near gate C", riderId: rider.id,
  });
  await demoOrder({
    customer: customerB, lines: [{ productId: pPots, quantity: 1 }, { productId: pBlender, quantity: 1 }], zoneId: zones[4].id,
    paymentMethod: "mpesa", path: ["confirmed", "packed", "out_for_delivery"], daysAgo: 0, name: "Grace Njeri", phone: "254711987654",
    address: "Karen Hardy, Tinderet Avenue, Kihunguro Cottage", landmark: "Next to the white fig tree", riderId: rider.id, pay: "deposit",
  });
  await demoOrder({
    customer: customerA, lines: [{ productId: pPan, quantity: 1 }, { productId: pWhisk, quantity: 2 }], zoneId: zones[1].id,
    paymentMethod: "mpesa", pay: "full", path: ["confirmed", "packed", "out_for_delivery"], daysAgo: 0, name: "Amina Yusuf", phone: "254701234567",
    address: "Tom Mboya Street, Elite Arcade, Shop 18", landmark: "Ground floor next to photocopy shop", riderId: rider2.id,
  });

  const deliveredPlans = [
    { daysAgo: 2, zone: zones[1], lines: [{ productId: pMix, quantity: 1 }], method: "till" as const, name: "Amina Yusuf", phone: "254701234567", addr: "Koinange Street, Chester House, 6th Floor", landmark: "Reception desk" },
    { daysAgo: 5, zone: zones[2], lines: [{ productId: pKettle, quantity: 3 }, { productId: pScale, quantity: 1 }], method: "mpesa" as const, name: "Grace Njeri", phone: "254711987654", addr: "Argwings Kodhek Rd, Hurlingham Plaza 12", landmark: "Near Java courtyard" },
    { daysAgo: 8, zone: zones[3], lines: [{ productId: pPots, quantity: 3 }, { productId: pToaster, quantity: 2 }], method: "mpesa" as const, name: "Amina Yusuf", phone: "254701234567", addr: "Peponi Road, Spring Valley Court B4", landmark: "Cream gate with brass numbers" },
    { daysAgo: 12, zone: zones[4], lines: [{ productId: pMix, quantity: 1 }, { productId: pWhisk, quantity: 2 }], method: "mpesa" as const, name: "Grace Njeri", phone: "254711987654", addr: "Mbagathi Way, Rongai Business Centre, Unit 7", landmark: "Opposite petrol station" },
    { daysAgo: 18, zone: zones[2], lines: [{ productId: pMicrowave, quantity: 1 }, { productId: pPan, quantity: 2 }], method: "till" as const, name: "Amina Yusuf", phone: "254701234567", addr: "Woodlands Road, Lavington Corner House 3", landmark: "Yellow terracotta gate" },
  ];
  for (const d of deliveredPlans) {
    await demoOrder({
      customer: d.daysAgo % 2 === 0 ? customerA : customerB,
      lines: d.lines, zoneId: d.zone.id, paymentMethod: d.method,
      path: ["confirmed", "packed", "out_for_delivery", "delivered"], daysAgo: d.daysAgo,
      name: d.name, phone: d.phone, address: d.addr, landmark: d.landmark,
      riderId: d.daysAgo % 2 === 0 ? rider.id : rider2.id, pay: "deposit",
    });
  }

  // One cancelled while unconfirmed and one after confirmation (stock returned!)
  await demoOrder({
    customer: customerA, lines: [{ productId: pPots, quantity: 1 }], zoneId: zones[2].id,
    paymentMethod: "mpesa", path: ["cancelled"], daysAgo: 3, name: "Amina Yusuf", phone: "254701234567",
    address: "Kindaruma Road, Blue Pearl Apartments, Flat 4B", landmark: "Opposite Kilimani Primary gate",
  });
  await demoOrder({
    customer: customerB, lines: [{ productId: pMix, quantity: 1 }], zoneId: zones[3].id,
    paymentMethod: "mpesa", pay: "deposit", path: ["confirmed", "cancelled"], daysAgo: 6, name: "Grace Njeri", phone: "254711987654",
    address: "Woodvale Grove, Parklands 2nd Ave, House 12", landmark: "Near City Park market back gate",
  });

  // A couple of price history events for the history timeline
  await db.insert(priceHistory).values([
    { productId: pPots, oldPrice: 13500, newPrice: 12800, oldSalePrice: null, newSalePrice: 11500, note: "Price review", changedById: owner.id, changedByName: owner.name, createdAt: new Date(Date.now() - 9 * 86400000) },
    { productId: pScale, oldPrice: 4200, newPrice: 3800, oldSalePrice: null, newSalePrice: 3400, note: "Weekly offer intro", changedById: owner.id, changedByName: owner.name, createdAt: new Date(Date.now() - 5 * 86400000) },
  ]);

  await logAudit({ actorName: "System", action: "seed.demo", details: "Demo data seeded" });

  return {
    seeded: true,
    message: "Demo seeded successfully.",
    accounts: DEMO_ACCOUNTS,
    tempGeneratorAvailable: typeof generateTempPassword === "function",
  };
}
