import { requireAuth } from "@/lib/auth";
import { canViewOrder, getOrderDetail } from "@/lib/orders";
import { ApiError, handleApiError, toInt } from "@/lib/utils";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req);
    const { id } = await ctx.params;
    const oid = toInt(id);
    const order = await getOrderDetail(oid);
    if (!order || !canViewOrder(user, order)) {
      throw new ApiError(404, "We could not find that order in your account.");
    }
    return Response.json({ order });
  } catch (err) {
    return handleApiError(err);
  }
}
