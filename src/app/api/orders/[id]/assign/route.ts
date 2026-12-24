import { eq } from "drizzle-orm";
import { db } from "@/db";
import { orders, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { getOrderDetail } from "@/lib/orders";
import { moneyDue } from "@/lib/money";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit, notify } from "@/lib/audit";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req, ["owner", "staff"]);
    const { id } = await ctx.params;
    const oid = toInt(id);
    const rows = await db.select().from(orders).where(eq(orders.id, oid)).limit(1);
    const order = rows[0];
    if (!order) throw new ApiError(404, "Order not found.");
    if (order.status === "cancelled") throw new ApiError(400, "Cannot assign a rider to a cancelled order.");

    const body = await readJson<Record<string, unknown>>(req);
    const riderIdRaw = body.riderId;
    let rider: typeof users.$inferSelect | null = null;
    if (riderIdRaw !== null && riderIdRaw !== undefined && riderIdRaw !== "" && riderIdRaw !== "0") {
      const rid = toInt(riderIdRaw);
      const rRows = await db.select().from(users).where(eq(users.id, rid)).limit(1);
      if (!rRows[0] || rRows[0].role !== "rider") throw new ApiError(400, "Selected user is not a rider.");
      if (!rRows[0].active) throw new ApiError(400, "That rider account is deactivated.");
      rider = rRows[0];
    }

    await db
      .update(orders)
      .set({ riderId: rider ? rider.id : null, assignedAt: rider ? new Date() : null, updatedAt: new Date() })
      .where(eq(orders.id, oid));

    const { balanceDue } = moneyDue(order);
    if (rider) {
      await notify({
        userId: rider.id,
        title: `Delivery assigned: ${order.orderNumber}`,
        body: `${order.zoneName} — ${order.deliveryAddress} · ${balanceDue > 0 ? `Collect KES ${balanceDue.toLocaleString()} on delivery` : "Paid in full, nothing to collect"}`,
        type: "delivery",
        orderId: order.id,
      });
    }

    await logAudit({
      actorId: user.id,
      actorName: user.name,
      action: rider ? "order.rider_assigned" : "order.rider_unassigned",
      entity: "order",
      entityId: oid,
      details: { riderId: rider?.id || null, riderName: rider?.name || null },
    });

    return Response.json({ ok: true, order: await getOrderDetail(oid) });
  } catch (err) {
    return handleApiError(err);
  }
}
