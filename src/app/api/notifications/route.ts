import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { handleApiError, readJson } from "@/lib/utils";

export async function GET(req: Request) {
  try {
    const user = await requireAuth(req, undefined, { allowPasswordChange: true });
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, user.id))
      .orderBy(desc(notifications.id))
      .limit(100);
    const unread = await db
      .select({ c: sql<number>`count(*)` })
      .from(notifications)
      .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
    return Response.json({ notifications: rows, unread: unread[0]?.c || 0 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAuth(req, undefined, { allowPasswordChange: true });
    const body = await readJson<Record<string, unknown>>(req);
    if (body.all) {
      await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
    } else if (Array.isArray(body.ids)) {
      const ids = body.ids.map(Number).filter((n) => Number.isFinite(n));
      if (ids.length) {
        await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, user.id), inArray(notifications.id, ids)));
      }
    }
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
