import { requireAuth } from "@/lib/auth";
import { checkMpesaReadiness, sendStkPush } from "@/lib/mpesa";
import { normalizePhone } from "@/lib/phone";
import { ApiError, handleApiError, readJson } from "@/lib/utils";

/** Sends a KES 1 prompt so the owner can check the keys. It is not linked to any order. */
export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, ["owner"]);
    const body = await readJson<Record<string, unknown>>(req);
    const phone = normalizePhone(String(body.phone || user.phone || ""), { required: true });
    const readiness = await checkMpesaReadiness();
    if (!readiness.configured) throw new ApiError(400, `Still needed: ${readiness.missing.join(", ")}. Save these first.`);
    const push = await sendStkPush({ phone, amount: 1, reference: "TEST", description: "Test", callbackToken: "test" });
    const sent = push.outcome === "accepted";
    return Response.json({
      ok: sent,
      sent,
      message: sent ? `Safaricom accepted the request. A KES 1 prompt should appear on ${phone}.` : push.message,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
