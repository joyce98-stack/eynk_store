import { eq } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import { generateTempPassword, hashPassword, requireAuth, toPublicUser } from "@/lib/auth";
import { normalizePhone } from "@/lib/phone";
import { ApiError, handleApiError, readJson, toInt } from "@/lib/utils";
import { logAudit } from "@/lib/audit";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAuth(req, ["owner"]);
    const { id } = await ctx.params;
    const uid = toInt(id);
    const rows = await db.select().from(users).where(eq(users.id, uid)).limit(1);
    const target = rows[0];
    if (!target) throw new ApiError(404, "User not found.");

    const body = await readJson<Record<string, unknown>>(req);

    if (body.action === "reset_password") {
      if (target.id === actor.id) {
        throw new ApiError(400, "For your own account use Change password so you are not locked out.");
      }
      const temp = generateTempPassword();
      await db
        .update(users)
        .set({ passwordHash: hashPassword(temp), mustChangePassword: true, active: true })
        .where(eq(users.id, target.id));
      await db.delete(sessions).where(eq(sessions.userId, target.id));
      await logAudit({
        actorId: actor.id,
        actorName: actor.name,
        action: "user.password_reset_by_owner",
        entity: "user",
        entityId: target.id,
        details: { email: target.email },
      });
      return Response.json({
        ok: true,
        temporaryPassword: temp,
        email: target.email,
        name: target.name,
        message: `Temporary password for ${target.name}. They must choose a new password when they next sign in.`,
      });
    }

    if (target.id === actor.id && body.active === false) {
      throw new ApiError(400, "You cannot deactivate your own account.");
    }

    const name = body.name !== undefined ? String(body.name).trim() : target.name;
    if (name.length < 2) throw new ApiError(400, "Name is too short.");
    const phone = body.phone !== undefined ? normalizePhone(String(body.phone), { required: false }) : target.phone;
    const active = body.active !== undefined ? Boolean(body.active) : target.active;

    await db.update(users).set({ name, phone, active }).where(eq(users.id, target.id));
    const updated = await db.select().from(users).where(eq(users.id, target.id)).limit(1);
    if (!active) await db.delete(sessions).where(eq(sessions.userId, target.id));

    await logAudit({
      actorId: actor.id,
      actorName: actor.name,
      action: "user.updated",
      entity: "user",
      entityId: target.id,
      details: { name, active },
    });
    return Response.json({ ok: true, user: toPublicUser(updated[0]) });
  } catch (err) {
    return handleApiError(err);
  }
}
