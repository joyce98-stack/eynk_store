import { ApiError } from "./utils";

/**
 * Normalise Kenyan phone numbers to international 2547XXXXXXXX (or 2541XXXXXXXX for 01-prefix lines).
 * Examples accepted: 0712345678, +254 712 345678, 254712345678, 712345678.
 */
export function normalizePhone(input: string, options: { required?: boolean } = {}): string {
  const raw = (input || "").trim();
  if (!raw) {
    if (options.required === false) return "";
    throw new ApiError(400, "Phone number is required (for example 0712 345 678).");
  }
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) {
    digits = "254" + digits.slice(1);
  } else if (digits.length === 9 && (digits.startsWith("7") || digits.startsWith("1"))) {
    digits = "254" + digits;
  }
  if (!/^254[17]\d{8}$/.test(digits)) {
    throw new ApiError(
      400,
      `“${raw}” is not a valid Kenyan phone number. Use the format 0712 345 678 or 254712345678.`
    );
  }
  return digits;
}

export function formatPhoneDisplay(phone: string) {
  if (!phone) return "";
  if (/^254\d{9}$/.test(phone)) {
    return `0${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}`;
  }
  return phone;
}
