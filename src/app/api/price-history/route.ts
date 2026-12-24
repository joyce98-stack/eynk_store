import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { priceHistory, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { handleApiError, toInt } from "@/lib/utils";

export async function GET(req: Request) {
  try {
    await requireAuth(req, ["owner", "staff"]);
    const url = new URL(req.url);
    const pid = toInt(url.searchParams.get("productId") || "");
    const rows = await db
      .select({
        id: priceHistory.id,
        productId: priceHistory.productId,
        productName: products.name,
        productCode: products.code,
        oldPrice: priceHistory.oldPrice,
        newPrice: priceHistory.newPrice,
        oldSalePrice: priceHistory.oldSalePrice,
        newSalePrice: priceHistory.newSalePrice,
        note: priceHistory.note,
        changedByName: priceHistory.changedByName,
        createdAt: priceHistory.createdAt,
      })
      .from(priceHistory)
      .innerJoin(products, eq(products.id, priceHistory.productId))
      .where(Number.isFinite(pid) ? eq(priceHistory.productId, pid) : undefined)
      .orderBy(desc(priceHistory.id))
      .limit(200);
    return Response.json({ history: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
