import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { hashPassword, requireAuth, verifyPassword } from "@/lib/auth";
import { ApiError, handleApiError, readJson } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  try {
    const user = await requireAuth(req, undefined, { allowPasswordChange: true });
    const body = await readJson<Record<string, unknown>>(req);
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || body.password || "");

    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    const dbUser = rows[0];
    if (!dbUser) throw new ApiError(401, "Account not found.");
    if (!verifyPassword(currentPassword, dbUser.passwordHash)) {
      throw new ApiError(400, "Your current password is incorrect.");
    }
    if (newPassword.length < 8) throw new ApiError(400, "Your new password must be at least 8 characters.");
    if (verifyPassword(newPassword, dbUser.passwordHash)) {
      throw new ApiError(400, "Choose a new password that is different from your current one.");
    }
    await db
      .update(users)
      .set({ passwordHash: hashPassword(newPassword), mustChangePassword: false })
      .where(eq(users.id, user.id));
    await logAudit({ actorId: user.id, actorName: user.name, action: "auth.password_changed", entity: "user", entityId: user.id });
    return Response.json({ ok: true, message: "Password updated. Use your new password next time you sign in." });
  } catch (err) {
    return handleApiError(err);
  }
}
