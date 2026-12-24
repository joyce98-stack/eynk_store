import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { passwordResets, sessions, users } from "@/db/schema";
import { hashPassword, hashToken } from "@/lib/auth";
import { ApiError, handleApiError, readJson } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(req);
    const token = String(body.token || "").trim();
    const password = String(body.password || body.newPassword || "");
    if (!token) throw new ApiError(400, "Reset token is missing. Use the full link from your reset message.");
    if (password.length < 8) throw new ApiError(400, "Choose a password of at least 8 characters.");

    const tokenHash = hashToken(token);
    const rows = await db
      .select()
      .from(passwordResets)
      .where(and(eq(passwordResets.tokenHash, tokenHash), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
      .limit(1);
    const pr = rows[0];
    if (!pr) throw new ApiError(400, "This reset link is invalid or has expired. Request a new one.");

    const uRows = await db.select().from(users).where(eq(users.id, pr.userId)).limit(1);
    if (!uRows[0]) throw new ApiError(404, "Account not found.");

    await db
      .update(users)
      .set({ passwordHash: hashPassword(password), mustChangePassword: false })
      .where(eq(users.id, pr.userId));
    await db.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, pr.id));
    await db.delete(sessions).where(eq(sessions.userId, pr.userId));
    await logAudit({ actorId: pr.userId, actorName: uRows[0].name, action: "auth.password_reset_token", entity: "user", entityId: pr.userId });

    return Response.json({ ok: true, message: "Your password has been reset. You can now sign in with your new password." });
  } catch (err) {
    return handleApiError(err);
  }
}
