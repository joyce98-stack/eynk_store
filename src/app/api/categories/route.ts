import { and, asc, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { categories, products } from "@/db/schema";
import { getAuthUser, requireAuth } from "@/lib/auth";
import { ApiError, handleApiError, readJson, slugify, toInt } from "@/lib/utils";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const user = await getAuthUser(req);
  const staff = user && (user.role === "owner" || user.role === "staff") && !user.mustChangePassword;
  const showAll = url.searchParams.get("all") === "1" && staff;

  const rows = await db
    .select({
      id: categories.id,
      name: categories.name,
      slug: categories.slug,
      description: categories.description,
      note: categories.note,
      sortOrder: categories.sortOrder,
      active: categories.active,
      productCount: count(products.id),
    })
    .from(categories)
    .leftJoin(products, and(eq(products.categoryId, categories.id), showAll ? undefined : eq(products.visible, true)))
    .where(showAll ? undefined : eq(categories.active, true))
    .groupBy(categories.id)
    .orderBy(asc(categories.sortOrder), asc(categories.name));

  return Response.json({ categories: rows });
}

export async function POST(req: Request) {
  try {
    await requireAuth(req, ["owner", "staff"]);
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name || "").trim();
    if (name.length < 2) throw new ApiError(400, "Category name must be at least 2 characters.");
    const baseSlug = slugify(name);
    let slug = baseSlug;
    let n = 2;
    while ((await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, slug)).limit(1)).length) {
      slug = `${baseSlug}-${n++}`;
    }
    const maxOrder = await db.select({ m: sql<number>`coalesce(max(${categories.sortOrder}), 0)` }).from(categories);
    const inserted = await db
      .insert(categories)
      .values({
        name,
        slug,
        description: String(body.description || "").trim(),
        note: String(body.note || "").trim(),
        sortOrder: body.sortOrder !== undefined ? toInt(body.sortOrder, 0) : (maxOrder[0]?.m || 0) + 1,
        active: true,
      })
      .$returningId();
    const category = await db.select().from(categories).where(eq(categories.id, inserted[0].id)).limit(1);
    return Response.json({ ok: true, category: category[0] }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
