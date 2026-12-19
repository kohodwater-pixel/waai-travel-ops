import { sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { managersOf } from "./context";

export type NotifyInput = {
  userId?: string | null;
  departmentId?: string | null;
  type: string;
  severity?: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  body?: string;
  entityType?: string;
  entityId?: string;
  link?: string;
  dedupeKey?: string;
};

/** Inserts a notification; with a dedupeKey the same alert is never created twice. */
export async function notify(n: NotifyInput, exec: typeof db | Tx = db) {
  const res = await exec.insert(schema.notifications).values({
    userId: n.userId ?? null,
    departmentId: n.departmentId ?? null,
    type: n.type,
    severity: n.severity ?? "INFO",
    title: n.title,
    body: n.body ?? null,
    entityType: n.entityType ?? null,
    entityId: n.entityId ?? null,
    link: n.link ?? null,
    dedupeKey: n.dedupeKey ?? null,
  }).onConflictDoNothing({ target: schema.notifications.dedupeKey }).returning({ id: schema.notifications.id });
  return res.length > 0;
}

/** Notify a user, or — when nobody is assigned — the managers of the department. */
export async function notifyOwnerOrManagers(
  ownerId: string | null, departmentId: string | null, n: Omit<NotifyInput, "userId">,
) {
  if (ownerId) return notify({ ...n, userId: ownerId, dedupeKey: n.dedupeKey ? `${n.dedupeKey}:${ownerId}` : undefined });
  const mgrs = await managersOf(departmentId);
  let created = false;
  for (const m of mgrs) {
    created = (await notify({ ...n, userId: m.id, departmentId, dedupeKey: n.dedupeKey ? `${n.dedupeKey}:${m.id}` : undefined })) || created;
  }
  return created;
}

export async function unreadCount(userId: string) {
  const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from notifications where user_id = ${userId} and read_at is null`);
  return Number(r.rows[0]?.n ?? 0);
}
