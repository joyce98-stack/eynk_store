import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, notifications, users } from "@/db/schema";

// Accepts either the global db or a Drizzle transaction handle.
export type DbOrTx = Pick<typeof db, "insert" | "select" | "update" | "delete" | "execute">;

export async function logAudit(
  params: {
    actorId?: number | null;
    actorName?: string;
    action: string;
    entity?: string;
    entityId?: string | number;
    details?: unknown;
  },
  conn: DbOrTx = db
) {
  await conn.insert(auditLogs).values({
    actorId: params.actorId ?? null,
    actorName: params.actorName || "System",
    action: params.action,
    entity: params.entity || "",
    entityId: params.entityId !== undefined ? String(params.entityId) : "",
    details: params.details !== undefined ? JSON.stringify(params.details) : "",
  });
}

export async function notify(
  params: {
    userId: number;
    title: string;
    body?: string;
    type?: string;
    orderId?: number | null;
  },
  conn: DbOrTx = db
) {
  await conn.insert(notifications).values({
    userId: params.userId,
    title: params.title,
    body: params.body || "",
    type: params.type || "info",
    orderId: params.orderId ?? null,
  });
}

export async function notifyStoreTeam(
  params: { title: string; body?: string; type?: string; orderId?: number | null },
  conn: DbOrTx = db
) {
  const team = await conn
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.role, ["owner", "staff"]), eq(users.active, true)));
  for (const member of team) {
    await conn.insert(notifications).values({
      userId: member.id,
      title: params.title,
      body: params.body || "",
      type: params.type || "order",
      orderId: params.orderId ?? null,
    });
  }
}
