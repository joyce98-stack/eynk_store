import {
  mysqlTable,
  serial,
  int as integer,
  text,
  varchar,
  boolean,
  timestamp,
  uniqueIndex,
  index,
  bigint,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable(
  "users",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    email: varchar("email", { length: 255 }).notNull().unique(),
    phone: text("phone").notNull().default(""),
    passwordHash: text("password_hash").notNull(),
    role: varchar("role", { length: 32 }).notNull().default("customer"), // customer | owner | staff | rider
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("users_role_idx").on(t.role)]
);

export const sessions = mysqlTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    tokenHash: varchar("token_hash", { length: 128 }).notNull().unique(),
    userId: bigint("user_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)]
);

export const categories = mysqlTable("categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  slug: varchar("slug", { length: 191 }).notNull().unique(),
  description: text("description").notNull().default(""),
  note: text("note").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export const products = mysqlTable(
  "products",
  {
    id: serial("id").primaryKey(),
    code: varchar("code", { length: 64 }).notNull().unique(),
    name: text("name").notNull(),
    slug: varchar("slug", { length: 191 }).notNull(),
    categoryId: bigint("category_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => categories.id),
    description: text("description").notNull().default(""),
    specifications: text("specifications").notNull().default("{}"),
    price: integer("price").notNull(), // integer KES
    salePrice: integer("sale_price"), // nullable integer KES
    stock: integer("stock").notNull().default(0),
    visible: boolean("visible").notNull().default(true),
    featured: boolean("featured").notNull().default(false),
    createdById: bigint("created_by_id", { mode: "number", unsigned: true }).references(() => users.id),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("products_slug_idx").on(t.slug),
    index("products_category_idx").on(t.categoryId),
  ]
);

export const productImages = mysqlTable(
  "product_images",
  {
    id: serial("id").primaryKey(),
    productId: bigint("product_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    path: text("path").notNull(), // file path only, e.g. /media/products/cake-tins.jpg
    sortOrder: integer("sort_order").notNull().default(0),
    alt: text("alt").notNull().default(""),
  },
  (t) => [index("product_images_product_idx").on(t.productId)]
);

export const productVariants = mysqlTable(
  "product_variants",
  {
    id: serial("id").primaryKey(),
    productId: bigint("product_id", { mode: "number", unsigned: true }).notNull().references(() => products.id, { onDelete: "cascade" }),
    sku: varchar("sku", { length: 64 }).notNull().default(""),
    name: text("name").notNull(),
    price: integer("price"),
    stock: integer("stock").notNull().default(0),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("product_variants_product_idx").on(t.productId)]
);

export const promotions = mysqlTable(
  "promotions",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    code: varchar("code", { length: 64 }).notNull().unique(),
    kind: varchar("kind", { length: 24 }).notNull().default("percent"), // percent | fixed | bundle
    amount: integer("amount").notNull().default(0),
    productIds: text("product_ids").notNull().default("[]"),
    minimumSubtotal: integer("minimum_subtotal").notNull().default(0),
    active: boolean("active").notNull().default(true),
    startsAt: timestamp("starts_at", { mode: "date" }),
    endsAt: timestamp("ends_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("promotions_active_idx").on(t.active)]
);

export const priceHistory = mysqlTable(
  "price_history",
  {
    id: serial("id").primaryKey(),
    productId: bigint("product_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    oldPrice: integer("old_price").notNull(),
    newPrice: integer("new_price").notNull(),
    oldSalePrice: integer("old_sale_price"),
    newSalePrice: integer("new_sale_price"),
    note: text("note").notNull().default(""),
    changedById: bigint("changed_by_id", { mode: "number", unsigned: true }).references(() => users.id),
    changedByName: text("changed_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("price_history_product_idx").on(t.productId)]
);

export const deliveryZones = mysqlTable("delivery_zones", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  fee: integer("fee").notNull().default(0),
  freeAbove: integer("free_above"), // optional KES threshold
  eta: text("eta").notNull().default(""),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export const storeSettings = mysqlTable("store_settings", {
  id: integer("id").primaryKey().default(1),
  storeName: text("store_name").notNull().default("EYNK Store"),
  phone: text("phone").notNull().default("0712 345 678"),
  whatsapp: text("whatsapp").notNull().default("254712345678"),
  tillNumber: text("till_number").notNull().default("5123456"),
  location: text("location").notNull().default("Ngong Road, Nairobi, Kenya"),
  openingHours: text("opening_hours").notNull().default("Mon–Sat, 8:30am – 6:00pm"),
  minimumOrder: integer("minimum_order").notNull().default(0),
  freeDeliveryAbove: integer("free_delivery_above"),
  lowStockThreshold: integer("low_stock_threshold").notNull().default(5),
  currency: text("currency").notNull().default("KES"),
  depositPercent: integer("deposit_percent").notNull().default(50), // share of the total paid when ordering; 0 = pay on delivery
  mpesaEnv: text("mpesa_env").notNull().default("sandbox"), // sandbox | production
  mpesaType: text("mpesa_type").notNull().default("paybill"), // paybill | till
  mpesaShortCode: text("mpesa_short_code").notNull().default("174379"),
  mpesaConsumerKey: text("mpesa_consumer_key").notNull().default(""),
  mpesaConsumerSecret: text("mpesa_consumer_secret").notNull().default(""),
  mpesaPasskey: text("mpesa_passkey").notNull().default(""),
  mpesaCallbackUrl: text("mpesa_callback_url").notNull().default(""),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
});

export const orders = mysqlTable(
  "orders",
  {
    id: serial("id").primaryKey(),
    orderNumber: varchar("order_number", { length: 64 }).notNull().unique(),
    customerId: bigint("customer_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => users.id),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    customerEmail: text("customer_email").notNull().default(""),
    deliveryAddress: text("delivery_address").notNull(),
    zoneId: bigint("zone_id", { mode: "number", unsigned: true }).references(() => deliveryZones.id),
    zoneName: text("zone_name").notNull(),
    landmark: text("landmark").notNull().default(""),
    preferredDate: text("preferred_date").notNull().default(""),
    preferredTime: text("preferred_time").notNull().default(""),
    notes: text("notes").notNull().default(""),
    status: varchar("status", { length: 32 }).notNull().default("received"), // received | confirmed | packed | out_for_delivery | delivered | cancelled
    paymentMethod: text("payment_method").notNull().default("cod"), // cod | till | mpesa
    paymentStatus: text("payment_status").notNull().default("unpaid"), // unpaid | pending | part_paid | deposit_paid | paid
    itemsSubtotal: integer("items_subtotal").notNull(),
    promotionCode: varchar("promotion_code", { length: 64 }).notNull().default(""),
    discountAmount: integer("discount_amount").notNull().default(0),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    depositAmount: integer("deposit_amount").notNull().default(0), // fixed when the order is placed
    amountPaid: integer("amount_paid").notNull().default(0), // always the sum of completed payments
    riderId: bigint("rider_id", { mode: "number", unsigned: true }).references(() => users.id),
    assignedAt: timestamp("assigned_at", { mode: "date" }),
    stockDeducted: boolean("stock_deducted").notNull().default(false),
    staffNotes: text("staff_notes").notNull().default(""),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("orders_customer_idx").on(t.customerId),
    index("orders_status_idx").on(t.status),
    index("orders_rider_idx").on(t.riderId),
  ]
);

export const orderItems = mysqlTable(
  "order_items",
  {
    id: serial("id").primaryKey(),
    orderId: bigint("order_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: bigint("product_id", { mode: "number", unsigned: true }).references(() => products.id),
    variantId: bigint("variant_id", { mode: "number", unsigned: true }).references(() => productVariants.id, { onDelete: "set null" }),
    variantName: text("variant_name").notNull().default(""),
    productCode: text("product_code").notNull().default(""),
    productName: text("product_name").notNull(),
    imagePath: text("image_path").notNull().default(""),
    regularPrice: integer("regular_price").notNull(),
    unitPrice: integer("unit_price").notNull(), // effective unit price snapshot at order time
    quantity: integer("quantity").notNull(),
    lineTotal: integer("line_total").notNull(),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)]
);

export const productReviews = mysqlTable(
  "product_reviews",
  {
    id: serial("id").primaryKey(),
    productId: bigint("product_id", { mode: "number", unsigned: true }).notNull().references(() => products.id, { onDelete: "cascade" }),
    userId: bigint("user_id", { mode: "number", unsigned: true }).notNull().references(() => users.id, { onDelete: "cascade" }),
    orderId: bigint("order_id", { mode: "number", unsigned: true }).notNull().references(() => orders.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    visible: boolean("visible").notNull().default(true),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_reviews_order_product_idx").on(t.orderId, t.productId), index("product_reviews_product_idx").on(t.productId)]
);

export const orderEvents = mysqlTable(
  "order_events",
  {
    id: serial("id").primaryKey(),
    orderId: bigint("order_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    note: text("note").notNull().default(""),
    actorId: integer("actor_id"),
    actorName: text("actor_name").notNull().default(""),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId)]
);

export const payments = mysqlTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    orderId: bigint("order_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    method: text("method").notNull(), // mpesa | till | cash
    purpose: text("purpose").notNull().default("payment"), // deposit | balance | refund
    amount: integer("amount").notNull(),
    phone: text("phone").notNull().default(""),
    status: text("status").notNull().default("pending"), // pending | completed | failed | cancelled
    reference: text("reference").notNull().default(""), // Till ref or M-Pesa receipt
    checkoutRequestId: text("checkout_request_id").notNull().default(""),
    merchantRequestId: text("merchant_request_id").notNull().default(""),
    resultDesc: text("result_desc").notNull().default(""),
    callbackTokenHash: varchar("callback_token_hash", { length: 128 }).notNull().default(""), // proves a callback came from Safaricom
    lastCheckedAt: timestamp("last_checked_at", { mode: "date" }),
    confirmedByName: text("confirmed_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("payments_order_idx").on(t.orderId), index("payments_callback_idx").on(t.callbackTokenHash)]
);

export const notifications = mysqlTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: bigint("user_id", { mode: "number", unsigned: true })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    type: text("type").notNull().default("info"),
    orderId: integer("order_id"),
    readAt: timestamp("read_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId)]
);

export const auditLogs = mysqlTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    actorId: integer("actor_id"),
    actorName: text("actor_name").notNull().default(""),
    action: text("action").notNull(),
    entity: varchar("entity", { length: 64 }).notNull().default(""),
    entityId: varchar("entity_id", { length: 64 }).notNull().default(""),
    details: text("details").notNull().default(""),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("audit_logs_entity_idx").on(t.entity, t.entityId)]
);

export const passwordResets = mysqlTable("password_resets", {
  id: serial("id").primaryKey(),
  userId: bigint("user_id", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
  usedAt: timestamp("used_at", { mode: "date" }),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type DeliveryZone = typeof deliveryZones.$inferSelect;
export type StoreSettings = typeof storeSettings.$inferSelect;
