import { eq } from "drizzle-orm";
import { db } from "@/db";
import { categories } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { ApiError, handleApiError, readJson, slugify, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req, ["owner", "staff"]);
    const { id } = await ctx.params;
    const cid = toInt(id);
    const rows = await db.select().from(categories).where(eq(categories.id, cid)).limit(1);
    const cat = rows[0];
    if (!cat) throw new ApiError(404, "Category not found.");
    const body = await readJson<Record<string, unknown>>(req);
    const name = body.name !== undefined ? String(body.name).trim() : cat.name;
    if (name.length < 2) throw new ApiError(400, "Category name must be at least 2 characters.");

    await db
      .update(categories)
      .set({
        name,
        slug: cat.slug,
        description: body.description !== undefined ? String(body.description).trim() : cat.description,
        note: body.note !== undefined ? String(body.note).trim() : cat.note,
        sortOrder: body.sortOrder !== undefined ? toInt(body.sortOrder, cat.sortOrder) : cat.sortOrder,
        active: body.active !== undefined ? Boolean(body.active) : cat.active,
      })
      .where(eq(categories.id, cid));
    const updated = await db.select().from(categories).where(eq(categories.id, cid)).limit(1);

    await logAudit({
      actorId: user.id,
      actorName: user.name,
      action: "category.updated",
      entity: "category",
      entityId: cid,
      details: { name, active: updated[0].active },
    });
    return Response.json({ ok: true, category: updated[0] });
  } catch (err) {
    return handleApiError(err);
  }
}
