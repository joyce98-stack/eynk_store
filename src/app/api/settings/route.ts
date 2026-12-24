import { eq } from "drizzle-orm";
import { db } from "@/db";
import { storeSettings } from "@/db/schema";
import { getAuthUser, requireAuth } from "@/lib/auth";
import { getSettings, ownerSettings, publicSettings } from "@/lib/settings";
import { checkMpesaReadiness } from "@/lib/mpesa";
import { normalizePhone } from "@/lib/phone";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function GET(req: Request) {
  const user = await getAuthUser(req);
  const s = await getSettings();
  if (user?.role === "owner" && !user.mustChangePassword) {
    const readiness = await checkMpesaReadiness();
    return Response.json({ settings: { ...ownerSettings(s), mpesaReady: readiness.configured }, mpesaReadiness: readiness });
  }
  const { configured } = await checkMpesaReadiness();
  return Response.json({ settings: { ...publicSettings(s), mpesaReady: configured } });
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAuth(req, ["owner"]);
    await getSettings(); // ensure row exists
    const body = await readJson<Record<string, unknown>>(req);
    const current = await getSettings();

    const storeName = body.storeName !== undefined ? String(body.storeName).trim() : current.storeName;
    if (storeName.length < 2) throw new ApiError(400, "Store name cannot be empty.");

    const minimumOrder = body.minimumOrder !== undefined ? toInt(body.minimumOrder) : current.minimumOrder;
    if (!Number.isFinite(minimumOrder) || minimumOrder < 0) throw new ApiError(400, "Minimum order must be 0 or more.");

    const lowStockThreshold = body.lowStockThreshold !== undefined ? toInt(body.lowStockThreshold) : current.lowStockThreshold;
    if (!Number.isFinite(lowStockThreshold) || lowStockThreshold < 0) throw new ApiError(400, "Low stock threshold must be 0 or more.");

    let freeDeliveryAbove = current.freeDeliveryAbove;
    if (body.freeDeliveryAbove !== undefined) {
      if (body.freeDeliveryAbove === null || String(body.freeDeliveryAbove).trim() === "") freeDeliveryAbove = null;
      else {
        const f = toInt(body.freeDeliveryAbove);
        if (!Number.isFinite(f) || f < 1) throw new ApiError(400, "Free delivery threshold must be at least KES 1, or blank.");
        freeDeliveryAbove = f;
      }
    }

    const phone = body.phone !== undefined
      ? (String(body.phone).trim() ? normalizePhone(String(body.phone), { required: true }) : current.phone)
      : current.phone;
    const whatsapp = body.whatsapp !== undefined
      ? (String(body.whatsapp).trim() ? normalizePhone(String(body.whatsapp), { required: true }) : current.whatsapp)
      : current.whatsapp;

    const mpesaEnv = body.mpesaEnv !== undefined ? String(body.mpesaEnv) : current.mpesaEnv;
    if (!["sandbox", "production"].includes(mpesaEnv)) throw new ApiError(400, "M-Pesa environment must be sandbox or production.");

    const mpesaType = body.mpesaType !== undefined ? String(body.mpesaType) : current.mpesaType;
    if (!["paybill", "till"].includes(mpesaType)) throw new ApiError(400, "Choose Paybill or Till.");

    const depositPercent = body.depositPercent !== undefined ? toInt(body.depositPercent) : current.depositPercent;
    if (!Number.isFinite(depositPercent) || depositPercent < 0 || depositPercent > 100) {
      throw new ApiError(400, "Deposit must be between 0 and 100 percent.");
    }

    let siteAddress = current.mpesaCallbackUrl;
    if (body.mpesaCallbackUrl !== undefined) {
      const typed = String(body.mpesaCallbackUrl).trim();
      try {
        siteAddress = typed ? new URL(typed).origin : "";
      } catch {
        throw new ApiError(400, "Enter the full website address, for example https://eynkstore.co.ke");
      }
    }

    await db
      .update(storeSettings)
      .set({
        storeName,
        phone,
        whatsapp,
        tillNumber: body.tillNumber !== undefined ? String(body.tillNumber).trim() : current.tillNumber,
        location: body.location !== undefined ? String(body.location).trim() : current.location,
        openingHours: body.openingHours !== undefined ? String(body.openingHours).trim() : current.openingHours,
        minimumOrder,
        freeDeliveryAbove,
        lowStockThreshold,
        depositPercent,
        mpesaEnv,
        mpesaType,
        mpesaShortCode: body.mpesaShortCode !== undefined ? String(body.mpesaShortCode).trim() : current.mpesaShortCode,
        // Secrets only update when a new non-empty value is supplied
        mpesaConsumerKey: String(body.mpesaConsumerKey || "").trim() || current.mpesaConsumerKey,
        mpesaConsumerSecret: String(body.mpesaConsumerSecret || "").trim() || current.mpesaConsumerSecret,
        mpesaPasskey: String(body.mpesaPasskey || "").trim() || current.mpesaPasskey,
        mpesaCallbackUrl: siteAddress,
        updatedAt: new Date(),
      })
      .where(eq(storeSettings.id, 1));

    await logAudit({
      actorId: user.id,
      actorName: user.name,
      action: "settings.updated",
      entity: "store_settings",
      entityId: 1,
      details: { storeName, minimumOrder, freeDeliveryAbove, depositPercent, mpesaEnv, mpesaType },
    });

    const updated = await getSettings();
    return Response.json({ ok: true, settings: ownerSettings(updated), mpesaReadiness: await checkMpesaReadiness(), message: "Settings saved." });
  } catch (err) {
    return handleApiError(err);
  }
}
