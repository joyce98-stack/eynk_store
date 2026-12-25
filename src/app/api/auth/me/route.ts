import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getAuthUser, requireAuth, toPublicUser } from "@/lib/auth";
import { normalizePhone } from "@/lib/phone";
import { ApiError, handleApiError, readJson } from "@/lib/utils";

export async function GET(req: Request) {
  const user = await getAuthUser(req);
  return Response.json({ user });
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAuth(req, undefined, { allowPasswordChange: false });
    const body = await readJson<Record<string, unknown>>(req);
    const name = String(body.name ?? user.name).trim();
    if (name.length < 2) throw new ApiError(400, "Name must be at least 2 characters.");
    const phone = body.phone !== undefined ? normalizePhone(String(body.phone), { required: false }) : user.phone;
    await db.update(users).set({ name, phone }).where(eq(users.id, user.id));
    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    return Response.json({ ok: true, user: toPublicUser(rows[0]) });
  } catch (err) {
    return handleApiError(err);
  }
}
