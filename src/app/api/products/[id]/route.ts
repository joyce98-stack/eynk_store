import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { categories, priceHistory, productImages, productVariants, products } from "@/db/schema";
import { getAuthUser, requireAuth } from "@/lib/auth";
import { getProductDetail, uniqueSlug, validatePriceFields } from "@/lib/products";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const pid = toInt(id);
    const user = await getAuthUser(req);
    const staff = user && (user.role === "owner" || user.role === "staff") && !user.mustChangePassword;
    const prod = await getProductDetail(pid, Boolean(staff));
    if (!prod) throw new ApiError(404, "We could not find that product. It may have been hidden from the shelf.");
    return Response.json({ product: prod });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req, ["owner", "staff"]);
    const { id } = await ctx.params;
    const pid = toInt(id);
    const rows = await db.select().from(products).where(eq(products.id, pid)).limit(1);
    const existing = rows[0];
    if (!existing) throw new ApiError(404, "Product not found.");

    const body = await readJson<Record<string, unknown>>(req);

    // Inline price-only or stock-only updates supported cleanly
    const priceProvided = body.price !== undefined || body.salePrice !== undefined;
    const nextPrice = priceProvided ? validatePriceFields(body.price ?? existing.price, body.salePrice !== undefined ? body.salePrice : existing.salePrice) : { price: existing.price, salePrice: existing.salePrice };

    let name = existing.name;
    if (body.name !== undefined) {
      name = String(body.name).trim();
      if (name.length < 2) throw new ApiError(400, "Product name must be at least 2 characters.");
    }

    let categoryId = existing.categoryId;
    if (body.categoryId !== undefined) {
      categoryId = toInt(body.categoryId);
      const cat = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
      if (!cat.length) throw new ApiError(400, "Please choose a valid category.");
    }

    const stock = body.stock !== undefined ? toInt(body.stock) : existing.stock;
    if (!Number.isFinite(stock) || stock < 0) throw new ApiError(400, "Stock must be zero or a positive whole number.");

    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    const specifications = body.specifications !== undefined ? JSON.stringify(cleanSpecifications(body.specifications)) : existing.specifications;
    const visible = body.visible !== undefined ? Boolean(body.visible) : existing.visible;
    const featured = body.featured !== undefined ? Boolean(body.featured) : existing.featured;
    const slug = name !== existing.name ? await uniqueSlug(name) : existing.slug;

    await db
      .update(products)
      .set({
        name,
        slug,
        categoryId,
        description,
        specifications,
        price: nextPrice.price,
        salePrice: nextPrice.salePrice,
        stock,
        visible,
        featured,
        updatedAt: new Date(),
      })
      .where(eq(products.id, pid));

    if (nextPrice.price !== existing.price || nextPrice.salePrice !== existing.salePrice) {
      await db.insert(priceHistory).values({
        productId: prodId(pid),
        oldPrice: existing.price,
        newPrice: nextPrice.price,
        oldSalePrice: existing.salePrice,
        newSalePrice: nextPrice.salePrice,
        note: String(body.note || (visible !== existing.visible ? "Price & visibility updated" : "Price edited")),
        changedById: user.id,
        changedByName: user.name,
      });
      await logAudit({
        actorId: user.id,
        actorName: user.name,
        action: "product.price_changed",
        entity: "product",
        entityId: pid,
        details: { oldPrice: existing.price, newPrice: nextPrice.price, oldSalePrice: existing.salePrice, newSalePrice: nextPrice.salePrice },
      });
    }

    if (stock !== existing.stock) {
      await logAudit({
        actorId: user.id,
        actorName: user.name,
        action: "product.stock_changed",
        entity: "product",
        entityId: pid,
        details: { oldStock: existing.stock, newStock: stock },
      });
    }

    if (visible !== existing.visible) {
      await logAudit({
        actorId: user.id,
        actorName: user.name,
        action: visible ? "product.shown" : "product.hidden",
        entity: "product",
        entityId: pid,
        details: { name },
      });
    }

    if (Array.isArray(body.images)) {
      const paths = body.images
        .filter((p): p is string => typeof p === "string")
        .filter((p) => p.startsWith("/media/") || p.startsWith("/images/"))
        .slice(0, 12);
      await db.delete(productImages).where(eq(productImages.productId, pid));
      if (paths.length) {
        await db.insert(productImages).values(paths.map((p, i) => ({ productId: pid, path: p, sortOrder: i, alt: name })));
      }
    }
    if (Array.isArray(body.variants)) {
      const existingVariants = await db.select().from(productVariants).where(eq(productVariants.productId, pid));
      const retained = new Set<number>();
      const variants = body.variants.slice(0, 50).map((value, index) => {
        const v = value as Record<string, unknown>;
        const variantName = String(v.name || "").trim().slice(0, 120);
        const variantStock = toInt(v.stock);
        const variantPrice = v.price === "" || v.price === undefined || v.price === null ? null : toInt(v.price);
        if (!variantName || !Number.isFinite(variantStock) || variantStock < 0 || (variantPrice !== null && (!Number.isFinite(variantPrice) || variantPrice < 1))) throw new ApiError(400, "Each variant needs a name, valid stock, and an optional positive price.");
        return { id: toInt(v.id), productId: pid, name: variantName, sku: String(v.sku || "").trim().slice(0, 64), price: variantPrice, stock: variantStock, active: v.active !== false, sortOrder: index };
      });
      for (const variant of variants) {
        const old = existingVariants.find((item) => item.id === variant.id);
        if (old) {
          retained.add(old.id);
          await db.update(productVariants).set({ name: variant.name, sku: variant.sku, price: variant.price, stock: variant.stock, active: variant.active, sortOrder: variant.sortOrder }).where(eq(productVariants.id, old.id));
        } else {
          await db.insert(productVariants).values({ productId: pid, name: variant.name, sku: variant.sku, price: variant.price, stock: variant.stock, active: variant.active, sortOrder: variant.sortOrder });
        }
      }
      const removedIds = existingVariants.filter((variant) => !retained.has(variant.id)).map((variant) => variant.id);
      if (removedIds.length) await db.update(productVariants).set({ active: false }).where(inArray(productVariants.id, removedIds));
      const activeVariants = await db.select({ stock: productVariants.stock }).from(productVariants).where(and(eq(productVariants.productId, pid), eq(productVariants.active, true)));
      await db.update(products).set({ stock: activeVariants.reduce((sum, variant) => sum + variant.stock, 0), updatedAt: new Date() }).where(eq(products.id, pid));
    }

    const prod = await getProductDetail(pid, true);
    return Response.json({ ok: true, product: prod || existing });
  } catch (err) {
    return handleApiError(err);
  }
}

function cleanSpecifications(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input as Record<string, unknown>).map(([key, value]) => [String(key).trim().slice(0, 80), String(value ?? "").trim().slice(0, 300)]).filter(([key, value]) => key && value).slice(0, 40));
}

function prodId(n: number) {
  return n;
}
