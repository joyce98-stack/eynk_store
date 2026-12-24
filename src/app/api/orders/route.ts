import { requireAuth } from "@/lib/auth";
import { getOrderDetail, listOrdersFor, placeOrder } from "@/lib/orders";
import { requestPrompt } from "@/lib/payments";
import { handleApiError, readJson } from "@/lib/utils";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const url = new URL(req.url);
    const orders = await listOrdersFor(user, {
      status: url.searchParams.get("status") || undefined,
      zoneId: url.searchParams.get("zoneId") || url.searchParams.get("area") || undefined,
      from: url.searchParams.get("from") || url.searchParams.get("date") || undefined,
      to: url.searchParams.get("to") || undefined,
      q: url.searchParams.get("q") || undefined,
      riderId: url.searchParams.get("riderId") || undefined,
      limit: Number(url.searchParams.get("limit") || 200),
    });
    return Response.json({ orders });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, ["customer"]);
    const body = await readJson<Record<string, unknown>>(req);
    const order = await placeOrder({ user, body });

    // If customer chose M-Pesa prompt, send to their specified phone AFTER order commits.
    let stk: { sent: boolean; message: string } | null = null;
    if (order.paymentMethod === "mpesa") {
      // The order is already saved, so a problem here must not look like a failed order.
      stk = await requestPrompt(order.id, String(body.mpesaPhone || order.customerPhone), user.name).catch((err) => ({
        sent: false,
        message: err instanceof Error ? err.message : "The M-Pesa prompt could not be sent.",
      }));
    }
    const detail = await getOrderDetail(order.id);
    return Response.json({ ok: true, order: detail, stk }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
