import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { db } from "@/db";
import { products, promotions } from "@/db/schema";
import { getAuthUser, requireAuth } from "@/lib/auth";
import { handleApiError, readJson, toInt, ApiError } from "@/lib/utils";

export async function GET(req: Request) {
  try {
    const now = new Date();
    const user = await getAuthUser(req);
    const rows = user?.role === "owner"
      ? await db.select().from(promotions)
      : await db.select().from(promotions).where(and(eq(promotions.active, true), or(isNull(promotions.startsAt), lte(promotions.startsAt, now)), or(isNull(promotions.endsAt), gte(promotions.endsAt, now))));
    return Response.json({ promotions: rows.map((row) => ({ ...row, productIds: JSON.parse(row.productIds || "[]") })) });
  } catch (err) { return handleApiError(err); }
}

export async function POST(req: Request) {
  try {
    await requireAuth(req, ["owner"]);
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name || "").trim();
    const code = String(body.code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 64);
    const kind = String(body.kind || "percent");
    const amount = toInt(body.amount);
    const productIds = Array.isArray(body.productIds) ? body.productIds.map((id) => toInt(id)).filter((id) => id > 0) : [];
    const minimumSubtotal = body.minimumSubtotal === undefined || body.minimumSubtotal === "" ? 0 : toInt(body.minimumSubtotal);
    if (name.length < 2 || code.length < 3) throw new ApiError(400, "Enter a promotion name and a code with at least 3 characters.");
    if (!["percent", "fixed", "bundle"].includes(kind)) throw new ApiError(400, "Choose percentage, fixed amount, or bundle discount.");
    if (amount < 1 || (kind !== "fixed" && amount > 100)) throw new ApiError(400, "Enter a valid promotion amount.");
    if (kind === "bundle" && productIds.length < 2) throw new ApiError(400, "Choose at least two products for a bundle.");
    if (kind === "bundle") {
      const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, productIds));
      if (found.length !== new Set(productIds).size) throw new ApiError(400, "Choose products that exist in the catalogue for this bundle.");
    }
    if (minimumSubtotal < 0) throw new ApiError(400, "Minimum subtotal cannot be negative.");
    const inserted = await db.insert(promotions).values({ name, code, kind, amount, productIds: JSON.stringify(productIds), minimumSubtotal, active: body.active !== false, startsAt: body.startsAt ? new Date(String(body.startsAt)) : null, endsAt: body.endsAt ? new Date(String(body.endsAt)) : null }).$returningId();
    const [promotion] = await db.select().from(promotions).where(eq(promotions.id, inserted[0].id)).limit(1);
    return Response.json({ promotion: { ...promotion, productIds } }, { status: 201 });
  } catch (err) { return handleApiError(err); }
}
