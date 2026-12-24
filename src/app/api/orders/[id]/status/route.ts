import { requireAuth } from "@/lib/auth";
import { changeOrderStatus, getOrderDetail } from "@/lib/orders";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req);
    const { id } = await ctx.params;
    const oid = toInt(id);
    const body = await readJson<Record<string, unknown>>(req);
    const nextStatus = String(body.status || body.nextStatus || "");
    if (!nextStatus) throw new ApiError(400, "Choose a status to move to.");
    const result = await changeOrderStatus({
      orderId: oid,
      actor: user,
      nextStatus,
      note: String(body.note || "").slice(0, 800),
      collectedPayment: Boolean(body.collectedPayment),
    });
    const order = await getOrderDetail(oid);
    return Response.json({ ok: true, order, refundWarning: result.refundWarning });
  } catch (err) {
    return handleApiError(err);
  }
}
