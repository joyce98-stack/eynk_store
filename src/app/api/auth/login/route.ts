import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, sessionCookieHeader, toPublicUser, verifyPassword } from "@/lib/auth";
import { ApiError, handleApiError, readJson } from "@/lib/utils";

export async function POST(req: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) throw new ApiError(400, "Enter your email and password.");

    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = rows[0];
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new ApiError(401, "Incorrect email or password.");
    }
    if (!user.active) throw new ApiError(403, "This account has been deactivated. Please contact EYNK Store.");

    const { token } = await createSession(user.id);
    return Response.json(
      { ok: true, token, user: toPublicUser(user) },
      { headers: { "Set-Cookie": sessionCookieHeader(token) } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
