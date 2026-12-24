import { getSettings } from "./settings";
import type { StoreSettings } from "@/db/schema";

/**
 * Safaricom Daraja client: sends the M-Pesa prompt and asks for its result.
 * It never touches orders. Recording money lives in payments.ts.
 */

const env = (name: string) => (process.env[name] || "").trim();

function siteOrigin(value: string) {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

function credentials(s: StoreSettings) {
  const envType = env("MPESA_TRANSACTION_TYPE");
  const type = envType ? (envType === "CustomerBuyGoodsOnline" ? "till" : "paybill") : s.mpesaType === "till" ? "till" : "paybill";
  const mode = env("MPESA_ENV") || s.mpesaEnv || "sandbox";
  return {
    mode,
    type,
    shortCode: env("MPESA_SHORT_CODE") || s.mpesaShortCode.trim(),
    // For a Till the short code is the store number, and the money goes to the Till number.
    tillNumber: env("MPESA_TILL_NUMBER") || s.tillNumber.trim(),
    consumerKey: env("MPESA_CONSUMER_KEY") || s.mpesaConsumerKey.trim(),
    consumerSecret: env("MPESA_CONSUMER_SECRET") || s.mpesaConsumerSecret.trim(),
    passkey: env("MPESA_PASSKEY") || s.mpesaPasskey.trim(),
    site: siteOrigin(env("MPESA_CALLBACK_URL") || s.mpesaCallbackUrl || env("APP_URL")),
    // MPESA_BASE_URL exists only so the tests can use a pretend Safaricom.
    baseUrl:
      env("MPESA_BASE_URL") ||
      (mode === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke"),
  };
}

type Credentials = ReturnType<typeof credentials>;

export async function checkMpesaReadiness() {
  const c = credentials(await getSettings());
  const missing: string[] = [];
  if (!c.consumerKey) missing.push("Consumer Key");
  if (!c.consumerSecret) missing.push("Consumer Secret");
  if (!c.passkey) missing.push("Passkey");
  if (!c.shortCode || (c.mode === "production" && c.shortCode === "174379")) missing.push("your own short code");
  if (c.type === "till" && !c.tillNumber) missing.push("Till number");
  if (!c.site) missing.push("website address");
  else if (!c.site.startsWith("https://") || /localhost|127\.0\.0\.1/.test(c.site)) {
    missing.push("a public https:// website address (Safaricom cannot reach localhost)");
  } else if (/mpesa|m-pesa|safaricom/i.test(c.site)) {
    missing.push('a website address without the words "mpesa" or "safaricom" (Safaricom rejects them)');
  }
  const envOverrides = [
    "MPESA_ENV",
    "MPESA_TRANSACTION_TYPE",
    "MPESA_SHORT_CODE",
    "MPESA_TILL_NUMBER",
    "MPESA_CONSUMER_KEY",
    "MPESA_CONSUMER_SECRET",
    "MPESA_PASSKEY",
    "MPESA_CALLBACK_URL",
  ].filter((k) => env(k));
  return { configured: missing.length === 0, missing, site: c.site, env: c.mode, type: c.type, envOverrides };
}

function nairobiTimestamp() {
  // Kenya is UTC+3 all year.
  return new Date(Date.now() + 3 * 3600_000).toISOString().replace(/\D/g, "").slice(0, 14);
}

function signedFields(c: Credentials) {
  const Timestamp = nairobiTimestamp();
  return {
    BusinessShortCode: c.shortCode,
    Password: Buffer.from(`${c.shortCode}${c.passkey}${Timestamp}`).toString("base64"),
    Timestamp,
  };
}

let cachedToken: { key: string; token: string; expiresAt: number } | null = null;

async function accessToken(c: Credentials) {
  const key = `${c.baseUrl}|${c.consumerKey}|${c.consumerSecret}`;
  if (cachedToken && cachedToken.key === key && cachedToken.expiresAt > Date.now()) return cachedToken.token;
  const res = await fetch(`${c.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${Buffer.from(`${c.consumerKey}:${c.consumerSecret}`).toString("base64")}` },
    signal: AbortSignal.timeout(15000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || !data.access_token) {
    throw new Error(`Safaricom did not accept the Consumer Key and Secret (HTTP ${res.status}).`);
  }
  const lifetime = Number(data.expires_in) || 3599;
  cachedToken = { key, token: String(data.access_token), expiresAt: Date.now() + Math.max(30, lifetime - 60) * 1000 };
  return cachedToken.token;
}

async function darajaPost(c: Credentials, path: string, body: Record<string, unknown>) {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(c);
    const res = await fetch(`${c.baseUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (attempt === 0 && (res.status === 401 || data.errorCode === "404.001.03")) {
      cachedToken = null; // the token expired early: fetch a new one and try once more
      continue;
    }
    return { status: res.status, data };
  }
}

export interface PushResult {
  /** "unknown" means the request may have reached Safaricom, so the customer might still get the prompt. */
  outcome: "accepted" | "rejected" | "unknown";
  message: string;
  checkoutRequestId: string;
  merchantRequestId: string;
}

export async function sendStkPush(params: {
  phone: string; // already normalised to 2547XXXXXXXX
  amount: number;
  reference: string;
  description: string;
  callbackToken: string;
}): Promise<PushResult> {
  const c = credentials(await getSettings());
  const none = { checkoutRequestId: "", merchantRequestId: "" };
  try {
    await accessToken(c);
  } catch (err) {
    return { outcome: "rejected", message: err instanceof Error ? err.message : "Could not sign in to Safaricom.", ...none };
  }
  try {
    const { status, data } = await darajaPost(c, "/mpesa/stkpush/v1/processrequest", {
      ...signedFields(c),
      TransactionType: c.type === "till" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
      Amount: params.amount,
      PartyA: params.phone,
      PartyB: c.type === "till" ? c.tillNumber : c.shortCode,
      PhoneNumber: params.phone,
      // The path avoids the word "mpesa", which Safaricom refuses in callback addresses.
      CallBackURL: `${c.site}/api/pay-notice/${params.callbackToken}`,
      AccountReference: params.reference.replace(/[^A-Za-z0-9]/g, "").slice(0, 12),
      TransactionDesc: params.description.slice(0, 13),
    });
    if (String(data.ResponseCode) === "0" && data.CheckoutRequestID) {
      return {
        outcome: "accepted",
        message: "Prompt sent.",
        checkoutRequestId: String(data.CheckoutRequestID),
        merchantRequestId: String(data.MerchantRequestID || ""),
      };
    }
    const reason = String(data.errorMessage || data.ResponseDescription || "");
    if (reason) return { outcome: "rejected", message: `Safaricom did not accept the request: ${reason}`, ...none };
    return { outcome: "unknown", message: `Safaricom gave no clear answer (HTTP ${status}).`, ...none };
  } catch {
    return { outcome: "unknown", message: "Safaricom did not answer in time.", ...none };
  }
}

// Only these codes mean the payment is over. Anything else, such as 4999 "still under processing", is not a failure.
const FINAL_FAILURES: Record<number, string> = {
  1: "There was not enough money in the M-Pesa account.",
  1019: "The prompt expired before it was answered.",
  1032: "The prompt was cancelled on the phone.",
  1037: "The phone did not respond. Check that it is on and has network.",
  2001: "The wrong M-Pesa PIN was entered.",
};

export function failureMessage(code: number, fallback = "") {
  return FINAL_FAILURES[code] || fallback || "The payment was not completed.";
}

export async function queryStkPush(
  checkoutRequestId: string
): Promise<{ state: "paid" | "failed" | "waiting"; message: string }> {
  try {
    const c = credentials(await getSettings());
    const { data } = await darajaPost(c, "/mpesa/stkpushquery/v1/query", {
      ...signedFields(c),
      CheckoutRequestID: checkoutRequestId,
    });
    const hasCode = data.ResultCode !== undefined && data.ResultCode !== null && String(data.ResultCode).trim() !== "";
    const code = Number(data.ResultCode);
    if (hasCode && code === 0) return { state: "paid", message: "Paid." };
    if (hasCode && FINAL_FAILURES[code]) return { state: "failed", message: FINAL_FAILURES[code] };
    return { state: "waiting", message: String(data.ResultDesc || data.errorMessage || "Still waiting for Safaricom.") };
  } catch {
    return { state: "waiting", message: "Could not reach Safaricom to check." };
  }
}
