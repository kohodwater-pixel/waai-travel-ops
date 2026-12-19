import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { AppError, ensure, seesAll, taskScope, type Actor } from "./context";
import { notify } from "./notify";
import { getRequestForActor } from "./crm";

export const taskInput = z.object({
  title: z.string().trim().min(2).max(300),
  description: z.string().max(5000).optional().nullable(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  dueAt: z.string().optional().nullable().transform((v) => (v ? new Date(v) : null)),
  assigneeId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  departmentId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  customerId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  requestId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  bookingId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  invoiceId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
});

export async function createTask(actor: Actor, raw: z.input<typeof taskInput>) {
  ensure(actor, "tasks:write");
  const d = taskInput.parse(raw);
  if (d.assigneeId && d.assigneeId !== actor.id) ensure(actor, "tasks:assign");
  let customerId = d.customerId;
  if (d.requestId) customerId = (await getRequestForActor(actor, d.requestId)).customerId;
  const [t] = await db.insert(schema.tasks).values({
    ...d, customerId, description: d.description ?? null, departmentId: d.departmentId ?? actor.departmentId,
    assigneeId: d.assigneeId ?? (d.departmentId ? null : actor.id), createdById: actor.id,
  }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "task", entityId: t.id, customerId, summary: t.title, after: t });
  if (t.assigneeId && t.assigneeId !== actor.id) {
    await notify({ userId: t.assigneeId, type: "TASK_ASSIGNED", title: `مهمة جديدة: ${t.title}`, entityType: "task", entityId: t.id, link: "/tasks" });
  }
  return t;
}

async function loadTask(actor: Actor, id: string) {
  const [t] = await db.select().from(schema.tasks).where(and(eq(schema.tasks.id, id), taskScope(actor))).limit(1);
  if (!t) throw new AppError("NOT_FOUND");
  return t;
}

export async function updateTask(actor: Actor, id: string, raw: Partial<z.input<typeof taskInput>>) {
  ensure(actor, "tasks:write");
  const before = await loadTask(actor, id);
  const d = taskInput.partial().parse(raw);
  if (d.assigneeId !== undefined && d.assigneeId !== before.assigneeId && d.assigneeId !== actor.id) ensure(actor, "tasks:assign");
  const [after] = await db.update(schema.tasks).set({ ...d, updatedAt: new Date() }).where(eq(schema.tasks.id, id)).returning();
  await audit({ userId: actor.id, action: "UPDATE", entityType: "task", entityId: id, customerId: after.customerId, before, after });
  if (d.assigneeId && d.assigneeId !== before.assigneeId) {
    await notify({ userId: d.assigneeId, type: "TASK_ASSIGNED", title: `مهمة مسندة إليك: ${after.title}`, entityType: "task", entityId: id, link: "/tasks" });
  }
  return after;
}

export async function setTaskStatus(actor: Actor, id: string, status: "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE" | "CANCELLED") {
  ensure(actor, "tasks:write");
  const before = await loadTask(actor, id);
  const [after] = await db.update(schema.tasks).set({
    status, completedAt: status === "DONE" ? new Date() : null, updatedAt: new Date(),
    assigneeId: before.assigneeId ?? (status === "IN_PROGRESS" || status === "DONE" ? actor.id : null),
  }).where(eq(schema.tasks.id, id)).returning();
  await audit({ userId: actor.id, action: "STATUS_CHANGE", entityType: "task", entityId: id, customerId: before.customerId, summary: `${before.title}: ${before.status} → ${status}` });
  return after;
}

export async function listTasks(actor: Actor, opts: { status?: string[]; mine?: boolean; requestId?: string; overdue?: boolean; departmentId?: string } = {}) {
  ensure(actor, "tasks:read");
  const conds = [taskScope(actor)];
  if (opts.status?.length) conds.push(inArray(schema.tasks.status, opts.status as never[]));
  if (opts.mine) conds.push(eq(schema.tasks.assigneeId, actor.id));
  if (opts.requestId) conds.push(eq(schema.tasks.requestId, opts.requestId));
  if (opts.departmentId) conds.push(eq(schema.tasks.departmentId, opts.departmentId));
  if (opts.overdue) conds.push(sql`${schema.tasks.dueAt} < now() and ${schema.tasks.status} in ('TODO','IN_PROGRESS','BLOCKED')`);
  return db.select({
    t: schema.tasks, assigneeName: schema.users.name, customerName: schema.customers.fullName, requestCode: schema.requests.code, deptNameAr: schema.departments.nameAr, deptNameEn: schema.departments.nameEn,
  }).from(schema.tasks)
    .leftJoin(schema.users, eq(schema.users.id, schema.tasks.assigneeId))
    .leftJoin(schema.customers, eq(schema.customers.id, schema.tasks.customerId))
    .leftJoin(schema.requests, eq(schema.requests.id, schema.tasks.requestId))
    .leftJoin(schema.departments, eq(schema.departments.id, schema.tasks.departmentId))
    .where(and(...conds)).orderBy(asc(schema.tasks.dueAt)).limit(500);
}

export async function claimTask(actor: Actor, id: string) {
  ensure(actor, "tasks:write");
  const t = await loadTask(actor, id);
  if (t.assigneeId && t.assigneeId !== actor.id && !seesAll(actor)) throw new AppError("ALREADY_ASSIGNED");
  await db.update(schema.tasks).set({ assigneeId: actor.id, updatedAt: new Date() }).where(eq(schema.tasks.id, id));
  await audit({ userId: actor.id, action: "CLAIM", entityType: "task", entityId: id, customerId: t.customerId, summary: t.title });
}
