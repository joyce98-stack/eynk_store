import { eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, priceHistory, productImages, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import {
  listProducts,
  nextProductCode,
  uniqueSlug,
  validatePriceFields,
} from "@/lib/products";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

function cleanImagePaths(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((p): p is string => typeof p === "string")
    .map((p) => p.trim())
    .filter((p) => p.startsWith("/media/") || p.startsWith("/images/"))
    .slice(0, 12);
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const includeHiddenParam = url.searchParams.get("includeHidden") === "1" || url.searchParams.get("includeHidden") === "true";
    let includeHidden = false;
    if (includeHiddenParam) {
      await requireAuth(req, ["owner", "staff"]);
      includeHidden = true;
    }
    const list = await listProducts({
      q: url.searchParams.get("q") || "",
      category: url.searchParams.get("category") || "",
      min: url.searchParams.get("min") || "",
      max: url.searchParams.get("max") || "",
      sort: url.searchParams.get("sort") || "featured",
      includeHidden,
      limit: Number(url.searchParams.get("limit") || 200),
      offset: Number(url.searchParams.get("offset") || 0),
    });
    return Response.json({ products: list, count: list.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, ["owner", "staff"]);
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name || "").trim();
    if (name.length < 2) throw new ApiError(400, "Product name is required.");
    const categoryId = toInt(body.categoryId);
    const catRows = await db.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (!catRows[0]) throw new ApiError(400, "Please choose a valid category.");

    const { price, salePrice } = validatePriceFields(body.price, body.salePrice);
    const stock = body.stock === undefined || body.stock === "" ? 0 : toInt(body.stock);
    if (!Number.isFinite(stock) || stock < 0) throw new ApiError(400, "Stock must be zero or a positive whole number.");

    const description = String(body.description || "").trim();
    const visible = body.visible === undefined ? true : Boolean(body.visible);
    const featured = Boolean(body.featured);
    const slug = await uniqueSlug(name);
    const code = await nextProductCode();
    const imagePaths = cleanImagePaths(body.images);

    const insertedId = await db
      .insert(products)
      .values({
        code,
        name,
        slug,
        categoryId,
        description,
        price,
        salePrice,
        stock,
        visible,
        featured,
        createdById: user.id,
      })
      .$returningId();
    const inserted = await db.select().from(products).where(eq(products.id, insertedId[0].id)).limit(1);
    const prod = inserted[0];

    if (imagePaths.length) {
      await db.insert(productImages).values(
        imagePaths.map((p, idx) => ({ productId: prod.id, path: p, sortOrder: idx, alt: prod.name }))
      );
    }
    await db.insert(priceHistory).values({
      productId: prod.id,
      oldPrice: 0,
      newPrice: price,
      oldSalePrice: null,
      newSalePrice: salePrice,
      note: "Initial price set at creation",
      changedById: user.id,
      changedByName: user.name,
    });
    await logAudit({
      actorId: user.id,
      actorName: user.name,
      action: "product.created",
      entity: "product",
      entityId: prod.id,
      details: { name, price, salePrice, stock, visible },
    });

    const all = await listProducts({ ids: [prod.id], includeHidden: true });
    return Response.json({ ok: true, product: all[0] }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
