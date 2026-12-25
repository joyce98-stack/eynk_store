import { eq } from "drizzle-orm";
import { db } from "@/db";
import { deliveryZones } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req, ["owner"]);
    const { id } = await ctx.params;
    const zid = toInt(id);
    const rows = await db.select().from(deliveryZones).where(eq(deliveryZones.id, zid)).limit(1);
    const zone = rows[0];
    if (!zone) throw new ApiError(404, "Delivery zone not found.");
    const body = await readJson<Record<string, unknown>>(req);
    const name = body.name !== undefined ? String(body.name).trim() : zone.name;
    if (name.length < 2) throw new ApiError(400, "Zone name is required.");
    const fee = body.fee !== undefined ? toInt(body.fee) : zone.fee;
    if (!Number.isFinite(fee) || fee < 0) throw new ApiError(400, "Fee must be 0 or more.");
    let freeAbove = zone.freeAbove;
    if (body.freeAbove !== undefined) {
      if (body.freeAbove === null || String(body.freeAbove).trim() === "") freeAbove = null;
      else {
        const f = toInt(body.freeAbove);
        if (!Number.isFinite(f) || f < 1) throw new ApiError(400, "Free delivery threshold must be at least 1.");
        freeAbove = f;
      }
    }
    await db
      .update(deliveryZones)
      .set({
        name,
        fee,
        freeAbove,
        eta: body.eta !== undefined ? String(body.eta).trim() : zone.eta,
        active: body.active !== undefined ? Boolean(body.active) : zone.active,
      })
      .where(eq(deliveryZones.id, zid));
    const updated = await db.select().from(deliveryZones).where(eq(deliveryZones.id, zid)).limit(1);
    await logAudit({ actorId: user.id, actorName: user.name, action: "zone.updated", entity: "delivery_zone", entityId: zid, details: { name, fee, freeAbove, active: updated[0].active } });
    return Response.json({ ok: true, zone: updated[0] });
  } catch (err) {
    return handleApiError(err);
  }
}
