import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users, type User } from "@/db/schema";
import { ApiError } from "./utils";

export type Role = "customer" | "owner" | "staff" | "rider";
export type SessionUser = Pick<
  User,
  "id" | "name" | "email" | "phone" | "role" | "mustChangePassword" | "active" | "createdAt"
>;

export const SESSION_COOKIE = "eynk_token";
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 30);

export function hashPassword(password: string): string {
  if (!password || password.length < 8) {
    throw new ApiError(400, "Password must be at least 8 characters.");
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, expected] = stored.split("$");
    if (scheme !== "scrypt" || !salt || !expected) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expected, "hex");
    return derived.length === expectedBuf.length && crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

export function generateTempPassword(): string {
  const words = ["Oven", "Whisk", "Cream", "Cocoa", "Tin", "Sage", "Loaf", "Crumb"];
  const w = words[crypto.randomInt(0, words.length)];
  return `${w}-${crypto.randomInt(1000, 9999)}!`;
}

export function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function toPublicUser(u: User): SessionUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    mustChangePassword: u.mustChangePassword,
    active: u.active,
    createdAt: u.createdAt,
  };
}

export async function createSession(userId: number) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
  return { token, expiresAt };
}

export async function destroySession(token: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).catch(() => undefined);
}

export function sessionCookieHeader(token: string, maxAgeSeconds = SESSION_DAYS * 24 * 60 * 60) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function extractToken(req: Request): string | null {
  const auth = req.headers.get("authorization") || "";
  const m = auth.match(/^(?:Token|Bearer)\s+(.+)$/i);
  if (m) return m[1].trim();
  const cookieHeader = req.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === SESSION_COOKIE && rest.length) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export async function getAuthUser(req: Request): Promise<SessionUser | null> {
  const token = extractToken(req);
  if (!token) return null;
  const rows = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const u = rows[0]?.user;
  if (!u || !u.active) return null;
  return toPublicUser(u);
}

export async function requireAuth(req: Request, roles?: Role[], opts: { allowPasswordChange?: boolean } = {}) {
  const user = await getAuthUser(req);
  if (!user) throw new ApiError(401, "Please sign in to continue.", "AUTH_REQUIRED");
  if (user.mustChangePassword && !opts.allowPasswordChange) {
    throw new ApiError(
      403,
      "For your security, choose a new password before continuing.",
      "MUST_CHANGE_PASSWORD"
    );
  }
  if (roles && roles.length && !roles.includes(user.role as Role)) {
    throw new ApiError(403, "You do not have permission to perform this action.", "FORBIDDEN");
  }
  return user;
}

export async function notifyRoleUsers(role: Role) {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.role, role), eq(users.active, true)));
}
