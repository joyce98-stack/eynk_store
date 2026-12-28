import { quoteCheckout } from "@/lib/orders";
import { handleApiError, readJson } from "@/lib/utils";

export async function POST(req: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(req);
    const quote = await quoteCheckout({ items: body.items, zoneId: body.zoneId as string | number | null | undefined, promotionCode: body.promotionCode });
    return Response.json(quote);
  } catch (err) {
    return handleApiError(err);
  }
}
