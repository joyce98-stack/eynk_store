import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, hashPassword, sessionCookieHeader, toPublicUser } from "@/lib/auth";
import { normalizePhone } from "@/lib/phone";
import { ApiError, handleApiError, readJson } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (name.length < 2) throw new ApiError(400, "Please enter your full name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Please enter a valid email address.");
    hashPassword(password); // validates minimum length before touching DB
    const phone = body.phone ? normalizePhone(String(body.phone), { required: false }) : "";

    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length) throw new ApiError(409, "An account with that email already exists. Please sign in instead.");

    // Public registration always creates a customer account — roles are granted only by the owner.
    const insertedId = await db
      .insert(users)
      .values({ name, email, phone, passwordHash: hashPassword(password), role: "customer" })
      .$returningId();
    const inserted = await db.select().from(users).where(eq(users.id, insertedId[0].id)).limit(1);
    const user = inserted[0];
    const { token } = await createSession(user.id);
    await logAudit({ actorId: user.id, actorName: user.name, action: "auth.register", entity: "user", entityId: user.id });

    return Response.json(
      { ok: true, token, user: toPublicUser(user) },
      { status: 201, headers: { "Set-Cookie": sessionCookieHeader(token) } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
