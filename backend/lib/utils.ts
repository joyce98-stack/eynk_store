export class ApiError extends Error {
  status: number;
  code?: string;
  extra?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function jsonOk(data: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(data, { status, headers });
}

export function handleApiError(err: unknown) {
  if (err instanceof ApiError) {
    return Response.json(
      { ok: false, error: err.message, code: err.code, ...(err.extra || {}) },
      { status: err.status }
    );
  }
  console.error("[EYNK API error]", err);
  const message = err instanceof Error ? err.message : "Unexpected server error";
  return Response.json({ ok: false, error: message }, { status: 500 });
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ApiError(400, "Please send valid JSON in the request body.");
  }
}

export function formatKES(amount: number | null | undefined) {
  const value = typeof amount === "number" && Number.isFinite(amount) ? amount : 0;
  return `KES ${Math.round(value).toLocaleString("en-KE")}`;
}

export function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";
}

export function toInt(value: unknown, fallback = NaN): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim() !== "" && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    return Math.round(Number(value));
  }
  return fallback;
}

export function statusLabel(status: string) {
  const map: Record<string, string> = {
    received: "Received",
    confirmed: "Confirmed",
    packed: "Packed",
    out_for_delivery: "Out for delivery",
    delivered: "Delivered",
    cancelled: "Cancelled",
  };
  return map[status] || status;
}

export const ORDER_STEPS = ["received", "confirmed", "packed", "out_for_delivery", "delivered"] as const;

export function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-KE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function todayISODate() {
  return new Date().toISOString().slice(0, 10);
}
