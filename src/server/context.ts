import { and, eq, or, inArray, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, ForbiddenError, type Permission, type Role } from "@/lib/rbac";

/** The acting employee. Server modules take this instead of reading cookies, so they are testable. */
export type Actor = { id: string; name: string; role: Role; departmentId: string | null; deptCode?: string | null };

export function canDo(actor: Actor, perm: Permission) {
  return can(actor.role, perm, actor.deptCode);
}

export function ensure(actor: Actor, perm: Permission) {
  if (!canDo(actor, perm)) throw new ForbiddenError(perm);
}

export class AppError extends Error {
  constructor(public code: string, public details?: unknown) {
    super(code);
  }
}

export function seesAll(actor: Actor) {
  return canDo(actor, "scope:all");
}

/**
 * Row-level scope for requests: managers/admins/accountants see everything,
 * others see requests they own, created, or that belong to their department.
 */
export function requestScope(actor: Actor): SQL | undefined {
  if (seesAll(actor)) return undefined;
  const parts: SQL[] = [
    eq(schema.requests.assigneeId, actor.id),
    eq(schema.requests.createdById, actor.id),
    // anyone who has (or had) work on the file keeps access after it moves to another department
    sql`exists (select 1 from tasks t where t.request_id = ${schema.requests.id} and (t.assignee_id = ${actor.id} or t.created_by_id = ${actor.id}${actor.departmentId ? sql` or t.department_id = ${actor.departmentId}` : sql``}))`,
    sql`exists (select 1 from bookings b where b.request_id = ${schema.requests.id} and b.assignee_id = ${actor.id})`,
  ];
  if (actor.departmentId) parts.push(eq(schema.requests.departmentId, actor.departmentId));
  return or(...parts);
}

export function taskScope(actor: Actor): SQL | undefined {
  if (seesAll(actor)) return undefined;
  const parts: SQL[] = [eq(schema.tasks.assigneeId, actor.id), eq(schema.tasks.createdById, actor.id)];
  if (actor.departmentId) parts.push(eq(schema.tasks.departmentId, actor.departmentId));
  return or(...parts);
}

/** Customer visible if: sees all, owns it, or has a visible request for it. */
export async function canSeeCustomer(actor: Actor, customerId: string) {
  if (seesAll(actor)) return true;
  const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, customerId) });
  if (!c) return false;
  if (c.ownerId === actor.id) return true;
  const scope = requestScope(actor);
  const r = await db.select({ id: schema.requests.id }).from(schema.requests)
    .where(and(eq(schema.requests.customerId, customerId), scope)).limit(1);
  return r.length > 0;
}

export async function assertCustomerVisible(actor: Actor, customerId: string) {
  if (!(await canSeeCustomer(actor, customerId))) throw new ForbiddenError("customer:scope");
}

export async function deptIdByCode(code: (typeof schema.deptCodeEnum.enumValues)[number]) {
  const d = await db.query.departments.findFirst({ where: eq(schema.departments.code, code) });
  return d?.id ?? null;
}

export async function managersOf(departmentId: string | null) {
  const where = departmentId
    ? and(eq(schema.users.active, true), or(
        and(eq(schema.users.role, "DEPT_MANAGER"), eq(schema.users.departmentId, departmentId)),
        eq(schema.users.role, "SUPER_ADMIN")))
    : and(eq(schema.users.active, true), inArray(schema.users.role, ["SUPER_ADMIN"]));
  return db.select().from(schema.users).where(where);
}
