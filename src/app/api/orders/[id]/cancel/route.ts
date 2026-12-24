import { requireAuth } from "@/lib/auth";
import { changeOrderStatus, getOrderDetail } from "@/lib/orders";
import { handleApiError, readJson, toInt } from "@/lib/utils";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req);
    const { id } = await ctx.params;
    const body = await readJson<Record<string, unknown>>(req).catch(() => ({} as Record<string, unknown>));
    const reason = String((body as Record<string, unknown>).reason || (body as Record<string, unknown>).note || "Cancelled by customer").slice(0, 500);
    const result = await changeOrderStatus({
      orderId: toInt(id),
      actor: user,
      nextStatus: "cancelled",
      note: reason,
    });
    const order = await getOrderDetail(toInt(id));
    return Response.json({ ok: true, order, refundWarning: result.refundWarning });
  } catch (err) {
    return handleApiError(err);
  }
}
