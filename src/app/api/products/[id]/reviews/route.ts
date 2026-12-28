import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { orderItems, orders, productReviews, products, users } from "@/db/schema";
import { getAuthUser, requireAuth } from "@/lib/auth";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const productId = toInt((await ctx.params).id);
    const product = await db.select({ id: products.id }).from(products).where(eq(products.id, productId)).limit(1);
    if (!product.length) throw new ApiError(404, "Product not found.");
    const reviews = await db.select({ id: productReviews.id, rating: productReviews.rating, title: productReviews.title, body: productReviews.body, createdAt: productReviews.createdAt, reviewer: users.name }).from(productReviews).innerJoin(users, eq(users.id, productReviews.userId)).where(and(eq(productReviews.productId, productId), eq(productReviews.visible, true))).orderBy(desc(productReviews.createdAt)).limit(100);
    const stats = reviews.reduce((acc, review) => ({ count: acc.count + 1, total: acc.total + review.rating }), { count: 0, total: 0 });
    const user = await getAuthUser(req);
    let canReview = false;
    if (user?.role === "customer") {
      const existing = await db.select({ id: productReviews.id }).from(productReviews).where(and(eq(productReviews.productId, productId), eq(productReviews.userId, user.id))).limit(1);
      const delivered = await db.select({ id: orders.id }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(and(eq(orderItems.productId, productId), eq(orders.customerId, user.id), eq(orders.status, "delivered"))).limit(1);
      canReview = !existing.length && delivered.length > 0;
    }
    return Response.json({ reviews, count: stats.count, average: stats.count ? Math.round((stats.total / stats.count) * 10) / 10 : null, canReview });
  } catch (err) { return handleApiError(err); }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(req, ["customer"]);
    const productId = toInt((await ctx.params).id);
    const body = await readJson<Record<string, unknown>>(req);
    const rating = toInt(body.rating);
    const title = String(body.title || "").trim().slice(0, 120);
    const reviewBody = String(body.body || "").trim().slice(0, 2000);
    if (rating < 1 || rating > 5) throw new ApiError(400, "Choose a rating from 1 to 5 stars.");
    if (reviewBody.length < 8) throw new ApiError(400, "Write at least 8 characters about the product.");
    const eligible = await db.select({ orderId: orderItems.orderId }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(and(eq(orderItems.productId, productId), eq(orders.customerId, user.id), eq(orders.status, "delivered"))).limit(1);
    if (!eligible.length) throw new ApiError(403, "Reviews are available after this product has been delivered to you.");
    const existing = await db.select({ id: productReviews.id }).from(productReviews).where(and(eq(productReviews.productId, productId), eq(productReviews.userId, user.id))).limit(1);
    if (existing.length) throw new ApiError(409, "You have already reviewed this product.");
    await db.insert(productReviews).values({ productId, userId: user.id, orderId: eligible[0].orderId, rating, title, body: reviewBody });
    return Response.json({ ok: true }, { status: 201 });
  } catch (err) { return handleApiError(err); }
}
