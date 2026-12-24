import { buildCartSnapshot } from "@/lib/orders";
import { handleApiError, readJson } from "@/lib/utils";

export async function POST(req: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(req);
    let items = body.items as unknown;
    // An empty cart is a valid state on screen — return zeros cleanly rather than an error.
    if (Array.isArray(items) && items.length === 0) {
      const { getSettings } = await import("@/lib/settings");
      const s = await getSettings();
      return Response.json({ lines: [], itemsSubtotal: 0, warnings: [], minimumOrder: s.minimumOrder, minimumOrderMet: s.minimumOrder === 0 });
    }
    const snap = await buildCartSnapshot(items, { strict: false });
    return Response.json(snap);
  } catch (err) {
    return handleApiError(err);
  }
}
