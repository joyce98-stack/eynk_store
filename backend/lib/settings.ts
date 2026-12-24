import { eq } from "drizzle-orm";
import { db } from "@/db";
import { storeSettings, type StoreSettings } from "@/db/schema";

export async function getSettings(): Promise<StoreSettings> {
  const rows = await db.select().from(storeSettings).where(eq(storeSettings.id, 1)).limit(1);
  if (rows[0]) return rows[0];
  const inserted = await db
    .insert(storeSettings)
    // Only the explicit demo seed supplies example contact and payment details.
    .values({ id: 1, phone: "", whatsapp: "", tillNumber: "", location: "", openingHours: "" })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return inserted[0];
  const again = await db.select().from(storeSettings).where(eq(storeSettings.id, 1)).limit(1);
  return again[0];
}

export function publicSettings(s: StoreSettings) {
  return {
    storeName: s.storeName,
    phone: s.phone,
    whatsapp: s.whatsapp,
    tillNumber: s.tillNumber,
    location: s.location,
    openingHours: s.openingHours,
    minimumOrder: s.minimumOrder,
    freeDeliveryAbove: s.freeDeliveryAbove,
    currency: s.currency,
    depositPercent: s.depositPercent,
  };
}

export function ownerSettings(s: StoreSettings) {
  return {
    ...s,
    // Never echo secret values back to the browser; only show whether they are set.
    mpesaConsumerKey: undefined,
    mpesaConsumerSecret: undefined,
    mpesaPasskey: undefined,
    hasConsumerKey: Boolean(s.mpesaConsumerKey || process.env.MPESA_CONSUMER_KEY),
    hasConsumerSecret: Boolean(s.mpesaConsumerSecret || process.env.MPESA_CONSUMER_SECRET),
    hasPasskey: Boolean(s.mpesaPasskey || process.env.MPESA_PASSKEY),
  };
}
