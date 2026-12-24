import { eq } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema";
import { hashToken } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { failureMessage } from "@/lib/mpesa";
import { failPrompt, settlePrompt } from "@/lib/payments";

/**
 * Safaricom posts the result of a prompt here. The address holds a secret made for that one payment and
 * given only to Safaricom, so nobody else can report an order as paid.
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const accepted = () => Response.json({ ResultCode: 0, ResultDesc: "Accepted" });
  const { token } = await ctx.params;
  if (!/^[a-f0-9]{48}$/.test(token)) return accepted();

  const rows = await db.select().from(payments).where(eq(payments.callbackTokenHash, hashToken(token))).limit(1);
  const payment = rows[0];
  if (!payment) return accepted();

  const payload = (await req.json().catch(() => null)) as {
    Body?: {
      stkCallback?: {
        CheckoutRequestID?: string;
        ResultCode?: number | string;
        ResultDesc?: string;
        CallbackMetadata?: { Item?: { Name?: string; Value?: unknown }[] };
      };
    };
  } | null;
  const result = payload?.Body?.stkCallback;
  if (!result || result.ResultCode === undefined) return accepted();

  const items = Array.isArray(result.CallbackMetadata?.Item) ? result.CallbackMetadata.Item : [];
  const value = (name: string) => items.find((i) => i.Name === name)?.Value;
  const paid = Number(result.ResultCode) === 0;
  const wrongRequest = Boolean(payment.checkoutRequestId) && result.CheckoutRequestID !== payment.checkoutRequestId;
  const wrongAmount = paid && value("Amount") !== undefined && Number(value("Amount")) !== payment.amount;
  if (wrongRequest || wrongAmount) {
    await logAudit({
      actorName: "M-Pesa",
      action: "payment.callback_mismatch",
      entity: "order",
      entityId: payment.orderId,
      details: { paymentId: payment.id, expected: payment.amount, got: value("Amount"), checkoutRequestId: result.CheckoutRequestID },
    });
    return accepted();
  }

  if (paid) await settlePrompt(payment.id, String(value("MpesaReceiptNumber") ?? ""));
  else await failPrompt(payment.id, failureMessage(Number(result.ResultCode), result.ResultDesc));
  return accepted();
}
