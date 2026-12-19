import { db, schema, type Tx } from "@/db";

type Exec = typeof db | Tx;

export type AuditInput = {
  userId?: string | null;
  actorLabel?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  customerId?: string | null;
  summary?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string | null;
};

/** Computes a field-level diff between two plain objects (ignores timestamps). */
export function diff(before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const skip = new Set(["updatedAt", "createdAt", "passwordHash"]);
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const k of keys) {
    if (skip.has(k)) continue;
    const a = norm(before?.[k]);
    const b = norm(after?.[k]);
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { from: a ?? null, to: b ?? null };
  }
  return out;
}

function norm(v: unknown) {
  if (v instanceof Date) return v.toISOString();
  return v;
}

export async function audit(input: AuditInput, exec: Exec = db) {
  const changes = input.before || input.after ? diff(input.before, input.after) : null;
  await exec.insert(schema.auditLogs).values({
    userId: input.userId ?? null,
    actorLabel: input.actorLabel ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    customerId: input.customerId ?? null,
    summary: input.summary ?? null,
    changes: changes && Object.keys(changes).length ? changes : null,
    ip: input.ip ?? null,
  });
}
