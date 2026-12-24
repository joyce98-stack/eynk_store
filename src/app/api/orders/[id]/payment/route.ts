import { requireAuth } from "@/lib/auth";
import { getOrderDetail } from "@/lib/orders";
import { confirmTillCode, recordManually, recordRefund, rejectTillCode, submitTillCode } from "@/lib/payments";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req, ["customer", "owner", "staff"]);
    const orderId = toInt((await ctx.params).id, 0);
    const order = await getOrderDetail(orderId);
    const isStore = user.role === "owner" || user.role === "staff";
    if (!order || (!isStore && order.customerId !== user.id)) throw new ApiError(404, "Order not found.");

    const body = await readJson<Record<string, unknown>>(req);
    const action = String(body.action || "");
    let message = "";

    if (action === "submit_reference") {
      await submitTillCode(orderId, body.reference, user);
      message = "Code saved. The store will check it and let you know. It is not marked as paid yet.";
    } else {
      if (!isStore) throw new ApiError(403, "Only the store can record payments.");
      if (action === "confirm_code") {
        const amount = body.amount === undefined || body.amount === "" ? null : toInt(body.amount);
        await confirmTillCode(orderId, toInt(body.paymentId, 0), amount, user);
        message = "Payment confirmed.";
      } else if (action === "reject_code") {
        await rejectTillCode(orderId, toInt(body.paymentId, 0), user);
        message = "Code rejected. The customer has been asked to check it.";
      } else if (action === "record") {
        await recordManually(orderId, { amount: toInt(body.amount), method: String(body.method || ""), reference: body.reference }, user);
        message = "Payment recorded.";
      } else if (action === "refund") {
        if (user.role !== "owner") throw new ApiError(403, "Only the owner can record a refund.");
        await recordRefund(orderId, body.reference, user);
        message = "Refund recorded.";
      } else {
        throw new ApiError(400, "Unknown payment action.");
      }
    }
    return Response.json({ ok: true, order: await getOrderDetail(orderId), message });
  } catch (err) {
    return handleApiError(err);
  }
}
