import { requireAuth, type SessionUser } from "@/lib/auth";
import { canViewOrder, getOrderDetail } from "@/lib/orders";
import { checkOrderPrompts, requestPrompt } from "@/lib/payments";
import { ApiError, handleApiError, toInt } from "@/lib/utils";

type Ctx = { params: Promise<{ id: string }> };

async function visibleOrder(user: SessionUser, ctx: Ctx) {
  const order = await getOrderDetail(toInt((await ctx.params).id, 0));
  if (!order || !canViewOrder(user, order)) throw new ApiError(404, "Order not found.");
  return order;
}

/** Send a prompt for the amount due now. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireAuth(req);
    const order = await visibleOrder(user, ctx);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const stk = await requestPrompt(order.id, String(body.phone || ""), user.name);
    return Response.json({ ok: stk.sent, stk, order: await getOrderDetail(order.id) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Check whether a waiting prompt has been paid. The order page calls this every few seconds. */
export async function PATCH(req: Request, ctx: Ctx) {
  try {
    const user = await requireAuth(req);
    const order = await visibleOrder(user, ctx);
    await checkOrderPrompts(order.id);
    return Response.json({ order: await getOrderDetail(order.id) });
  } catch (err) {
    return handleApiError(err);
  }
}
