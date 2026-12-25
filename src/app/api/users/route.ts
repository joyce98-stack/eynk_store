import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { orders, users } from "@/db/schema";
import { generateTempPassword, hashPassword, requireAuth, toPublicUser } from "@/lib/auth";
import { normalizePhone } from "@/lib/phone";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req);
    const url = new URL(req.url);
    const roleFilter = url.searchParams.get("role") || "";

    // Staff need a simple list of riders for assignment — nothing more.
    const isStaff = user.role === "owner" || user.role === "staff";
    if (!isStaff) throw new ApiError(403, "Only store staff can access user records.");
    if (user.role === "staff" && roleFilter !== "rider") {
      throw new ApiError(403, "Only the owner can view staff and customer accounts.");
    }

    const conds = roleFilter ? [eq(users.role, roleFilter)] : [];
    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        role: users.role,
        active: users.active,
        mustChangePassword: users.mustChangePassword,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(users.id));

    if (user.role === "staff" || roleFilter === "rider") {
      return Response.json({
        users: rows.filter((r) => r.role === "rider" || !roleFilter).map((r) => ({
          id: r.id,
          name: r.name,
          phone: r.phone,
          role: r.role,
          active: r.active,
        })),
      });
    }

    // Owner gets order stats too (real aggregates, zero for customers with no orders).
    const stats = await db
      .select({
        customerId: orders.customerId,
        count: sql<number>`count(*)`,
        spent: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' then ${orders.total} else 0 end), 0)`,
      })
      .from(orders)
      .groupBy(orders.customerId);
    const statsMap = new Map(stats.map((s) => [s.customerId, { count: Number(s.count), spent: Number(s.spent) }]));

    return Response.json({
      users: rows.map((r) => ({
        ...r,
        orderCount: statsMap.get(r.id)?.count || 0,
        totalSpent: statsMap.get(r.id)?.spent || 0,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireAuth(req, ["owner"]);
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const role = String(body.role || "staff");
    if (!["staff", "rider", "customer"].includes(role)) throw new ApiError(400, "Role must be staff, rider or customer.");
    if (name.length < 2) throw new ApiError(400, "Enter their full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address.");
    const phone = body.phone ? normalizePhone(String(body.phone), { required: false }) : "";

    const exists = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (exists.length) throw new ApiError(409, `An account with ${email} already exists.`);

    const temp = generateTempPassword();
    const insertedId = await db
      .insert(users)
      .values({
        name,
        email,
        phone,
        role,
        passwordHash: hashPassword(temp),
        mustChangePassword: true, // must choose their own password at first sign-in
        active: true,
      })
      .$returningId();
    const inserted = await db.select().from(users).where(eq(users.id, insertedId[0].id)).limit(1);

    await logAudit({
      actorId: actor.id,
      actorName: actor.name,
      action: "user.created",
      entity: "user",
      entityId: inserted[0].id,
      details: { name, email, role },
    });

    // Return temporary password ONCE so the owner can hand it over personally.
    return Response.json({ ok: true, user: toPublicUser(inserted[0]), temporaryPassword: temp }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
