import { requireAuth } from "@/lib/auth";
import { listOrdersFor } from "@/lib/orders";
import { handleApiError } from "@/lib/utils";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req, ["owner", "staff"]);
    const url = new URL(req.url);
    const orders = await listOrdersFor(user, {
      status: url.searchParams.get("status") || undefined,
      zoneId: url.searchParams.get("zoneId") || url.searchParams.get("area") || undefined,
      from: url.searchParams.get("from") || url.searchParams.get("date") || undefined,
      to: url.searchParams.get("to") || undefined,
      q: url.searchParams.get("q") || undefined,
      riderId: url.searchParams.get("riderId") || undefined,
    });
    return Response.json({ orders });
  } catch (err) {
    return handleApiError(err);
  }
}
