import { eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, priceHistory, productImages, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { listProducts, nextProductCode, saveUploadedImage, uniqueSlug, validatePriceFields } from "@/lib/products";
import { ApiError, handleApiError, slugify, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, ["owner", "staff"]);
    const form = await req.formData();

    const price = form.get("price");
    const categoryId = toInt(form.get("categoryId"));
    const stockRaw = form.get("stock");
    const nameRaw = String(form.get("name") || "").trim();
    const photo = form.get("photo");

    // Validate price & category first so we don't write orphan files on obvious mistakes.
    const { price: validPrice } = validatePriceFields(price, null);
    const catRows = await db.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (!catRows[0]) throw new ApiError(400, "Please pick a category for this product.");
    const stock = stockRaw === null || String(stockRaw).trim() === "" ? 1 : toInt(stockRaw);
    if (!Number.isFinite(stock) || stock < 0) throw new ApiError(400, "Stock must be 0 or a positive whole number (or leave blank for 1).");

    if (!(photo instanceof File) || photo.size === 0) {
      throw new ApiError(400, "Take or choose a photo of the item first.");
    }

    const imagePath = await saveUploadedImage(photo); // server revalidates JPG/PNG/WebP, size & 1600px shrink
    const code = await nextProductCode();
    // Name optional — create a tidy working name that can be completed later on Full edit.
    const name = nameRaw || `${catRows[0].name} find (${code})`;
    const slug = await uniqueSlug(nameRaw || `${slugify(catRows[0].name)}-${code.toLowerCase()}`);

    const insertedId = await db
      .insert(products)
      .values({
        code,
        name,
        slug,
        categoryId,
        description: String(form.get("description") || "").trim(),
        price: validPrice,
        salePrice: null,
        stock,
        visible: true, // goes live immediately!
        featured: false,
        createdById: user.id,
      })
      .$returningId();
    const inserted = await db.select().from(products).where(eq(products.id, insertedId[0].id)).limit(1);
    const prod = inserted[0];

    await db.insert(productImages).values({ productId: prod.id, path: imagePath, sortOrder: 0, alt: name });
    await db.insert(priceHistory).values({
      productId: prod.id,
      oldPrice: 0,
      newPrice: validPrice,
      oldSalePrice: null,
      newSalePrice: null,
      note: "Added via Quick Add",
      changedById: user.id,
      changedByName: user.name,
    });
    await logAudit({
      actorId: user.id,
      actorName: user.name,
      action: "product.quick_add",
      entity: "product",
      entityId: prod.id,
      details: { name, price: validPrice, stock, categoryId },
    });

    const all = await listProducts({ ids: [prod.id], includeHidden: true });
    return Response.json({ ok: true, product: all[0], live: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
