import { and, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { orderItems, orders, productImages } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { handleApiError } from "@/lib/utils";

export async function GET(req: Request) {
  try {
    await requireAuth(req, ["owner"]);
    const url = new URL(req.url);
    const period = url.searchParams.get("period") || "day"; // day | week | month
    const now = new Date();
    let fromDate: Date;
    let toDate = new Date(now);
    toDate.setHours(23, 59, 59, 999);

    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");

    if (fromParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam)) {
      fromDate = new Date(`${fromParam}T00:00:00+03:00`);
      if (toParam && /^\d{4}-\d{2}-\d{2}$/.test(toParam)) {
        toDate = new Date(`${toParam}T23:59:59+03:00`);
      }
    } else if (period === "week") {
      fromDate = new Date(now.getTime() - 56 * 86400000);
    } else if (period === "month") {
      fromDate = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    } else {
      fromDate = new Date(now.getTime() - 13 * 86400000);
      fromDate.setHours(0, 0, 0, 0);
    }

    const effectiveGroup = period === "week" ? "week" : period === "month" ? "month" : "day";
    const labelSql =
      effectiveGroup === "month"
        ? sql<string>`date_format(convert_tz(${orders.createdAt}, '+00:00', '+03:00'), '%Y-%m')`
        : effectiveGroup === "week"
          ? sql<string>`date_format(date_sub(convert_tz(${orders.createdAt}, '+00:00', '+03:00'), interval (dayofweek(convert_tz(${orders.createdAt}, '+00:00', '+03:00')) - 1) day), '%Y-%m-%d')`
          : sql<string>`date_format(convert_tz(${orders.createdAt}, '+00:00', '+03:00'), '%Y-%m-%d')`;

    const rangeCond = and(gte(orders.createdAt, fromDate), lte(orders.createdAt, toDate));
    const activeCond = and(rangeCond, ne(orders.status, "cancelled"));

    const salesRows = await db
      .select({
        label: labelSql,
        revenue: sql<number>`coalesce(sum(${orders.total}), 0)`,
        count: sql<number>`count(*)`,
      })
      .from(orders)
      .where(activeCond)
      .groupBy(labelSql)
      .orderBy(labelSql);

    // Build continuous buckets (real zeros where there were no sales — never fake numbers).
    const buckets: { label: string; revenue: number; count: number }[] = [];
    const salesMap = new Map(salesRows.map((r) => [String(r.label), { revenue: Number(r.revenue) || 0, count: Number(r.count) || 0 }]));
    if (effectiveGroup === "month") {
      const cursor = new Date(fromDate.getFullYear(), fromDate.getMonth(), 1);
      const end = new Date(toDate.getFullYear(), toDate.getMonth(), 1);
      while (cursor <= end) {
        const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
        buckets.push({ label: key, ...(salesMap.get(key) || { revenue: 0, count: 0 }) });
        cursor.setMonth(cursor.getMonth() + 1);
      }
    } else if (effectiveGroup === "week") {
      // group keys from SQL, sorted ascending (covers any week with orders)
      for (const r of salesRows) buckets.push({ label: String(r.label), revenue: Number(r.revenue), count: Number(r.count) });
    } else {
      const cursor = new Date(fromDate);
      cursor.setHours(0, 0, 0, 0);
      while (cursor <= toDate) {
        const key = cursor.toISOString().slice(0, 10);
        buckets.push({ label: key, ...(salesMap.get(key) || { revenue: 0, count: 0 }) });
        cursor.setDate(cursor.getDate() + 1);
      }
    }

    const statusRows = await db
      .select({ status: orders.status, count: sql<number>`count(*)` })
      .from(orders)
      .where(rangeCond)
      .groupBy(orders.status);
    const statusOrder = ["received", "confirmed", "packed", "out_for_delivery", "delivered", "cancelled"];
    const statusMap = new Map(statusRows.map((r) => [r.status, Number(r.count)]));
    const byStatus = statusOrder.map((s) => ({ status: s, count: statusMap.get(s) || 0 }));

    const totalsRows = await db
      .select({
        revenue: sql<number>`coalesce(sum(${orders.total}), 0)`,
        count: sql<number>`count(*)`,
        deliveredRevenue: sql<number>`coalesce(sum(case when ${orders.status} = 'delivered' then ${orders.total} else 0 end), 0)`,
        collected: sql<number>`coalesce(sum(${orders.amountPaid}), 0)`,
        outstanding: sql<number>`coalesce(sum(greatest(${orders.total} - ${orders.amountPaid}, 0)), 0)`,
        paidCount: sql<number>`sum(case when ${orders.paymentStatus} = 'paid' then 1 else 0 end)`,
      })
      .from(orders)
      .where(activeCond);
    const t = totalsRows[0] || { revenue: 0, count: 0, deliveredRevenue: 0, collected: 0, outstanding: 0, paidCount: 0 };

    const bestRows = await db
      .select({
        productId: orderItems.productId,
        name: orderItems.productName,
        code: orderItems.productCode,
        qty: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`,
        revenue: sql<number>`coalesce(sum(${orderItems.lineTotal}), 0)`,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(rangeCond, ne(orders.status, "cancelled")))
      .groupBy(orderItems.productId, orderItems.productName, orderItems.productCode)
      .orderBy(desc(sql`sum(${orderItems.quantity})`))
      .limit(8);

    const bestIds = bestRows.map((b) => b.productId).filter((x): x is number => x !== null);
    const imgRows = bestIds.length
      ? await db.select().from(productImages).where(inArray(productImages.productId, bestIds)).orderBy(productImages.sortOrder)
      : [];
    const imgMap = new Map<number, string>();
    for (const im of imgRows) if (!imgMap.has(im.productId)) imgMap.set(im.productId, im.path);

    const itemsSold = bestRows.reduce((s, b) => s + Number(b.qty), 0);

    return Response.json({
      period: effectiveGroup,
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
      buckets,
      totals: {
        revenue: Number(t.revenue) || 0,
        deliveredRevenue: Number(t.deliveredRevenue) || 0,
        collected: Number(t.collected) || 0,
        outstanding: Number(t.outstanding) || 0,
        orders: Number(t.count) || 0,
        paidOrders: Number(t.paidCount) || 0,
        averageOrder: t.count ? Math.round(Number(t.revenue) / Number(t.count)) : 0,
        cancelled: statusMap.get("cancelled") || 0,
      },
      byStatus,
      bestSellers: bestRows.map((b) => ({
        ...b,
        qty: Number(b.qty),
        revenue: Number(b.revenue),
        image: (b.productId && imgMap.get(b.productId)) || "",
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
