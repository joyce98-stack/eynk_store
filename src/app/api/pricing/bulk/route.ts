import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { priceHistory, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { applyBulkAmount, type BulkMode } from "@/lib/money";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, ["owner"]);
    const body = await readJson<Record<string, unknown>>(req);
    const mode = String(body.mode || "percent") as BulkMode;
    if (mode !== "percent" && mode !== "fixed") throw new ApiError(400, "Choose percent or fixed amount.");
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount === 0) throw new ApiError(400, "Enter a non-zero change (for example 10 for +10%, or -100 for −KES 100).");
    if (Math.abs(amount) > 100000) throw new ApiError(400, "That change is too large.");

    const categoryIdRaw = body.categoryId;
    const categoryId =
      categoryIdRaw === undefined || categoryIdRaw === null || categoryIdRaw === "" || categoryIdRaw === "all"
        ? null
        : toInt(categoryIdRaw);
    const includeSale = Boolean(body.includeSale);
    const dryRun = Boolean(body.dryRun);

    const rows = await db
      .select()
      .from(products)
      .where(categoryId ? eq(products.categoryId, categoryId) : undefined)
      .orderBy(asc(products.name));

    const preview = rows
      .map((p) => {
        const newPrice = applyBulkAmount(p.price, mode, amount, "price");
        let newSalePrice: number | null = null;
        if (includeSale && p.salePrice !== null) {
          const sp = applyBulkAmount(p.salePrice, mode, amount, "salePrice");
          newSalePrice = sp > 0 && sp < newPrice ? sp : null;
        } else {
          newSalePrice = p.salePrice !== null && p.salePrice >= newPrice ? null : p.salePrice;
        }
        return { id: p.id, name: p.name, code: p.code, oldPrice: p.price, newPrice, oldSalePrice: p.salePrice, newSalePrice };
      });

    if (dryRun) {
      return Response.json({ dryRun: true, count: preview.length, preview });
    }

    await db.transaction(async (tx) => {
      for (const item of preview) {
        await tx
          .update(products)
          .set({ price: item.newPrice, salePrice: item.newSalePrice, updatedAt: new Date() })
          .where(eq(products.id, item.id));
        await tx.insert(priceHistory).values({
          productId: item.id,
          oldPrice: item.oldPrice,
          newPrice: item.newPrice,
          oldSalePrice: item.oldSalePrice,
          newSalePrice: item.newSalePrice,
          note: `Bulk ${mode === "percent" ? `${amount}%` : `KES ${amount}`} adjustment`,
          changedById: user.id,
          changedByName: user.name,
        });
      }
      await logAudit({
        actorId: user.id,
        actorName: user.name,
        action: "pricing.bulk",
        entity: "category",
        entityId: categoryId || "all",
        details: { mode, amount, includeSale, count: preview.length },
      }, tx);
    });

    return Response.json({ ok: true, count: preview.length, preview });
  } catch (err) {
    return handleApiError(err);
  }
}
