import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import sharp from "sharp";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  orderItems,
  orders,
  productImages,
  productVariants,
  products,
  priceHistory,
  type Category,
  type Product,
} from "@/db/schema";
import { ApiError, slugify, toInt } from "./utils";
import { getSettings } from "./settings";

export const MEDIA_ROOT = path.join(process.cwd(), "backend", "media");
export const UPLOADS_DIR = path.join(MEDIA_ROOT, "uploads");
const MAX_IMAGE_BYTES = Number(process.env.MAX_IMAGE_BYTES || 10 * 1024 * 1024); // 10 MB raw limit
const MAX_DIMENSION = 1600;

export function effectivePriceExpr() {
  return sql`CASE WHEN ${products.salePrice} IS NOT NULL AND ${products.salePrice} > 0 AND ${products.salePrice} < ${products.price} THEN ${products.salePrice} ELSE ${products.price} END`;
}

export async function getReservedMap(productIds: number[], conn: Pick<typeof db, "select"> = db) {
  const map = new Map<number, number>();
  if (!productIds.length) return map;
  const rows = await conn
    .select({
      productId: orderItems.productId,
      qty: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(inArray(orderItems.productId, productIds), eq(orders.status, "received")))
    .groupBy(orderItems.productId);
  for (const r of rows) {
    if (r.productId !== null) map.set(r.productId, Number(r.qty) || 0);
  }
  return map;
}

export interface SerializedProduct {
  id: number;
  code: string;
  name: string;
  slug: string;
  categoryId: number;
  categoryName: string;
  categorySlug: string;
  description: string;
  specifications: Record<string, string>;
  price: number;
  salePrice: number | null;
  unitPrice: number;
  onSale: boolean;
  stock: number;
  reserved: number;
  availableStock: number;
  inStock: boolean;
  lowStock: boolean;
  visible: boolean;
  featured: boolean;
  images: string[];
  image: string;
  createdAt: string;
  variants?: { id: number; name: string; sku: string; price: number | null; stock: number; availableStock: number; active?: boolean }[];
}

export function mapProductRow(
  row: Product & { categoryName: string; categorySlug: string },
  images: string[],
  reserved = 0,
  lowStockThreshold = 5
): SerializedProduct {
  const unitPrice =
    row.salePrice !== null && row.salePrice > 0 && row.salePrice < row.price
      ? row.salePrice
      : row.price;
  const availableStock = Math.max(0, row.stock - reserved);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    slug: row.slug,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    categorySlug: row.categorySlug,
    description: row.description,
    specifications: (() => { try { return JSON.parse(row.specifications || "{}"); } catch { return {}; } })(),
    price: row.price,
    salePrice: row.salePrice,
    unitPrice,
    onSale: unitPrice < row.price,
    stock: row.stock,
    reserved,
    availableStock,
    inStock: availableStock > 0,
    lowStock: availableStock > 0 && availableStock <= lowStockThreshold,
    visible: row.visible,
    featured: row.featured,
    images,
    image: images[0] || "",
    createdAt: row.createdAt.toISOString(),
  };
}

export async function serializeProducts(rows: (Product & { categoryName: string; categorySlug: string })[], threshold?: number) {
  if (!rows.length) return [];
  const stockThreshold = threshold ?? (await getSettings()).lowStockThreshold;
  const ids = rows.map((r) => r.id);
  const imgs = await db
    .select()
    .from(productImages)
    .where(inArray(productImages.productId, ids))
    .orderBy(asc(productImages.sortOrder), asc(productImages.id));
  const imgMap = new Map<number, string[]>();
  for (const im of imgs) {
    const arr = imgMap.get(im.productId) || [];
    arr.push(im.path);
    imgMap.set(im.productId, arr);
  }
  const reservedMap = await getReservedMap(ids);
  const variantRows = await db.select().from(productVariants).where(and(inArray(productVariants.productId, ids), eq(productVariants.active, true))).orderBy(asc(productVariants.sortOrder), asc(productVariants.id));
  const variantIds = variantRows.map((variant) => variant.id);
  const reservedVariants = variantIds.length ? await db.select({ variantId: orderItems.variantId, qty: sql<number>`coalesce(sum(${orderItems.quantity}), 0)` }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(and(inArray(orderItems.variantId, variantIds), eq(orders.status, "received"))).groupBy(orderItems.variantId) : [];
  const reservedVariantMap = new Map(reservedVariants.filter((item) => item.variantId !== null).map((item) => [item.variantId as number, Number(item.qty) || 0]));
  const variantsByProduct = new Map<number, typeof variantRows>();
  for (const variant of variantRows) variantsByProduct.set(variant.productId, [...(variantsByProduct.get(variant.productId) || []), variant]);
  return rows.map((r) => {
    const mapped = mapProductRow(r, imgMap.get(r.id) || [], reservedMap.get(r.id) || 0, stockThreshold);
    const variants = variantsByProduct.get(r.id) || [];
    if (!variants.length) return mapped;
    const availableStock = variants.reduce((sum, variant) => sum + Math.max(0, variant.stock - (reservedVariantMap.get(variant.id) || 0)), 0);
    return { ...mapped, variants: variants.map((variant) => ({ id: variant.id, name: variant.name, sku: variant.sku, price: variant.price, stock: variant.stock, availableStock: Math.max(0, variant.stock - (reservedVariantMap.get(variant.id) || 0)), active: variant.active })), stock: variants.reduce((sum, variant) => sum + variant.stock, 0), availableStock, reserved: variants.reduce((sum, variant) => sum + (reservedVariantMap.get(variant.id) || 0), 0), inStock: availableStock > 0, lowStock: availableStock > 0 && availableStock <= stockThreshold };
  });
}

export async function listProducts(params: {
  q?: string;
  category?: string;
  min?: string | number;
  max?: string | number;
  sort?: string;
  includeHidden?: boolean;
  ids?: number[];
  limit?: number;
  offset?: number;
}) {
  const conditions = [];
  if (!params.includeHidden) {
    conditions.push(eq(products.visible, true), eq(categories.active, true));
  }
  if (params.q && params.q.trim()) {
    const term = `%${params.q.trim().toLowerCase()}%`;
    conditions.push(
      sql`(lower(${products.name}) like ${term} or lower(${products.description}) like ${term} or lower(${products.code}) like ${term} or lower(${categories.name}) like ${term})`
    );
  }
  if (params.category) {
    const catInt = toInt(params.category);
    if (Number.isFinite(catInt)) {
      conditions.push(eq(products.categoryId, catInt));
    } else {
      conditions.push(eq(categories.slug, params.category));
    }
  }
  const minVal = params.min !== undefined && params.min !== "" ? Number(params.min) : NaN;
  const maxVal = params.max !== undefined && params.max !== "" ? Number(params.max) : NaN;
  if (Number.isFinite(minVal)) conditions.push(sql`${effectivePriceExpr()} >= ${minVal}`);
  if (Number.isFinite(maxVal)) conditions.push(sql`${effectivePriceExpr()} <= ${maxVal}`);
  if (params.ids && params.ids.length) conditions.push(inArray(products.id, params.ids));

  let orderBy = sql`${products.featured} desc, ${products.id} asc`;
  switch (params.sort) {
    case "price_asc":
      orderBy = sql`${effectivePriceExpr()} asc, ${products.id} asc`;
      break;
    case "price_desc":
      orderBy = sql`${effectivePriceExpr()} desc, ${products.id} asc`;
      break;
    case "name":
      orderBy = sql`lower(${products.name}) asc`;
      break;
    case "newest":
      orderBy = desc(products.id);
      break;
    case "stock_asc":
      orderBy = sql`${products.stock} asc, ${products.id} asc`;
      break;
  }

  const where = conditions.length ? and(...conditions) : undefined;
  const query = db
    .select({
      product: products,
      categoryName: categories.name,
      categorySlug: categories.slug,
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .where(where)
    .orderBy(orderBy);

  const limit = Math.min(Math.max(params.limit || 200, 1), 500);
  const offset = Math.max(params.offset || 0, 0);
  const rows = await query.limit(limit).offset(offset);
  const mapped = rows.map((r) => ({
    ...r.product,
    categoryName: r.categoryName,
    categorySlug: r.categorySlug,
  }));
  return serializeProducts(mapped);
}

export async function getProductDetail(id: number, includeHidden = false) {
  const rows = await db
    .select({ product: products, categoryName: categories.name, categorySlug: categories.slug, categoryActive: categories.active })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .where(eq(products.id, id))
    .limit(1);
  if (!rows[0]) return null;
  if (!includeHidden && (!rows[0].product.visible || !rows[0].categoryActive)) return null;
  const list = await serializeProducts([
    { ...rows[0].product, categoryName: rows[0].categoryName, categorySlug: rows[0].categorySlug },
  ]);
  if (!list[0]) return null;
  if (includeHidden) {
    const allVariants = await db.select().from(productVariants).where(eq(productVariants.productId, id)).orderBy(asc(productVariants.sortOrder), asc(productVariants.id));
    return { ...list[0], variants: allVariants };
  }
  return list[0];
}

export async function nextProductCode() {
  const rows = await db.select({ id: products.id }).from(products).orderBy(desc(products.id)).limit(1);
  return `EYNK-${String((rows[0]?.id || 0) + 101).padStart(4, "0")}`;
}

export async function uniqueSlug(name: string) {
  const base = slugify(name);
  let candidate = base;
  let i = 2;
  while (true) {
    const existing = await db.select({ id: products.id }).from(products).where(eq(products.slug, candidate)).limit(1);
    if (!existing.length) return candidate;
    candidate = `${base}-${i++}`;
  }
}

export function validatePriceFields(priceInput: unknown, saleInput: unknown) {
  const price = toInt(priceInput);
  if (!Number.isFinite(price) || price < 1) {
    throw new ApiError(400, "Enter a valid selling price in KES (at least 1).");
  }
  let salePrice: number | null = null;
  if (saleInput !== undefined && saleInput !== null && String(saleInput).trim() !== "") {
    const sp = toInt(saleInput);
    if (!Number.isFinite(sp) || sp < 0) {
      throw new ApiError(400, "Sale price must be a positive KES amount or left blank.");
    }
    if (sp === 0) {
      salePrice = null;
    } else {
      if (sp >= price) {
        throw new ApiError(400, "Sale price must be lower than the regular price (leave blank for no sale).");
      }
      salePrice = sp;
    }
  }
  return { price, salePrice };
}

/**
 * Validate image bytes on the server with sharp (real format check, never trust filename/MIME header),
 * accept only JPEG, PNG, WebP within size limit, shrink to max 1600px JPEG and write to backend/media/uploads.
 */
export async function saveUploadedImage(file: File, subdir = "uploads") {
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new ApiError(400, "No photo file was uploaded.");
  }
  if (file.size <= 0) {
    throw new ApiError(400, "The uploaded photo file is empty.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ApiError(
      400,
      `Photo is ${(file.size / 1024 / 1024).toFixed(1)} MB — maximum allowed is ${(MAX_IMAGE_BYTES / 1024 / 1024).toFixed(0)} MB.`
    );
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new ApiError(400, "That file is not a readable image. Please upload a JPG, PNG or WebP photo.");
  }
  const allowed = ["jpeg", "png", "webp"];
  if (!meta.format || !allowed.includes(meta.format)) {
    throw new ApiError(
      400,
      `Only JPG, PNG and WebP photos are allowed (received format: ${meta.format || "unknown"}).`
    );
  }
  const dir = path.join(MEDIA_ROOT, subdir);
  await fs.mkdir(dir, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(5).toString("hex")}.jpg`;
  const outPath = path.join(dir, filename);
  await sharp(buffer)
    .rotate()
    .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toFile(outPath);
  return `/media/${subdir}/${filename}`;
}

export type { Category };
