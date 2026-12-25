import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { deliveryZones } from "@/db/schema";
import { getAuthUser, requireAuth } from "@/lib/auth";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const user = await getAuthUser(req);
  const isStaff = user && (user.role === "owner" || user.role === "staff") && !user.mustChangePassword;
  const showAll = url.searchParams.get("all") === "1" && Boolean(isStaff);
  const zones = await db
    .select()
    .from(deliveryZones)
    .where(showAll ? undefined : eq(deliveryZones.active, true))
    .orderBy(asc(deliveryZones.sortOrder), asc(deliveryZones.fee), asc(deliveryZones.name));
  return Response.json({ zones });
}

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, ["owner"]);
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name || "").trim();
    const fee = toInt(body.fee, 0);
    if (name.length < 2) throw new ApiError(400, "Zone name is required.");
    if (!Number.isFinite(fee) || fee < 0) throw new ApiError(400, "Delivery fee must be 0 or a positive KES amount.");
    let freeAbove: number | null = null;
    if (body.freeAbove !== undefined && body.freeAbove !== null && String(body.freeAbove).trim() !== "") {
      const f = toInt(body.freeAbove);
      if (!Number.isFinite(f) || f < 1) throw new ApiError(400, "Free delivery threshold must be at least KES 1, or leave blank.");
      freeAbove = f;
    }
    const inserted = await db
      .insert(deliveryZones)
      .values({
        name,
        fee,
        freeAbove,
        eta: String(body.eta || "").trim(),
        active: body.active === undefined ? true : Boolean(body.active),
      })
      .$returningId();
    const insertedZone = await db.select().from(deliveryZones).where(eq(deliveryZones.id, inserted[0].id)).limit(1);
    await logAudit({ actorId: user.id, actorName: user.name, action: "zone.created", entity: "delivery_zone", entityId: insertedZone[0].id, details: { name, fee, freeAbove } });
    return Response.json({ ok: true, zone: insertedZone[0] }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
