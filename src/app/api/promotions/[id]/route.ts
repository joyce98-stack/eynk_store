import { eq } from "drizzle-orm";
import { db } from "@/db";
import { promotions } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAuth(req, ["owner"]);
    const id = toInt((await ctx.params).id);
    const body = await readJson<Record<string, unknown>>(req);
    const existing = (await db.select().from(promotions).where(eq(promotions.id, id)).limit(1))[0];
    if (!existing) throw new ApiError(404, "Promotion not found.");
    const update: Partial<typeof promotions.$inferInsert> = {};
    if (body.name !== undefined) update.name = String(body.name).trim();
    if (body.active !== undefined) update.active = Boolean(body.active);
    if (body.amount !== undefined) update.amount = toInt(body.amount);
    if (body.minimumSubtotal !== undefined) update.minimumSubtotal = toInt(body.minimumSubtotal);
    if (body.productIds !== undefined) update.productIds = JSON.stringify(Array.isArray(body.productIds) ? body.productIds.map((value) => toInt(value)).filter((value) => value > 0) : []);
    if (body.startsAt !== undefined) update.startsAt = body.startsAt ? new Date(String(body.startsAt)) : null;
    if (body.endsAt !== undefined) update.endsAt = body.endsAt ? new Date(String(body.endsAt)) : null;
    await db.update(promotions).set(update).where(eq(promotions.id, id));
    const [promotion] = await db.select().from(promotions).where(eq(promotions.id, id)).limit(1);
    return Response.json({ promotion: { ...promotion, productIds: JSON.parse(promotion.productIds || "[]") } });
  } catch (err) { return handleApiError(err); }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAuth(req, ["owner"]);
    const id = toInt((await ctx.params).id);
    await db.update(promotions).set({ active: false }).where(eq(promotions.id, id));
    return Response.json({ ok: true });
  } catch (err) { return handleApiError(err); }
}
