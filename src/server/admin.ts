import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { ROLES } from "@/lib/rbac";
import { toCents } from "@/lib/money";
import { AppError, canDo, ensure, seesAll, type Actor } from "./context";

export const userInput = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
  phone: z.string().trim().max(32).optional().nullable().transform((v) => v || null),
  role: z.enum(ROLES),
  departmentId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  locale: z.enum(["ar", "en"]).default("ar"),
  active: z.boolean().default(true),
  password: z.string().min(8).max(100).optional().or(z.literal("")),
});

export async function saveUser(actor: Actor, raw: z.input<typeof userInput>, id?: string) {
  ensure(actor, "users:manage");
  const d = userInput.parse(raw);
  const { password, ...rest } = d;
  if (id) {
    const before = await db.query.users.findFirst({ where: eq(schema.users.id, id) });
    if (!before) throw new AppError("NOT_FOUND");
    if (id === actor.id && (d.role !== "SUPER_ADMIN" || !d.active)) throw new AppError("CANNOT_DEMOTE_SELF");
    const [after] = await db.update(schema.users).set({ ...rest, ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}), updatedAt: new Date() })
      .where(eq(schema.users.id, id)).returning();
    await audit({ userId: actor.id, action: "UPDATE", entityType: "user", entityId: id, before, after, summary: password ? "password reset" : undefined });
    return after;
  }
  if (!password) throw new AppError("PASSWORD_REQUIRED");
  const exists = await db.query.users.findFirst({ where: eq(schema.users.email, d.email) });
  if (exists) throw new AppError("EMAIL_TAKEN");
  const [u] = await db.insert(schema.users).values({ ...rest, passwordHash: await bcrypt.hash(password, 10) }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "user", entityId: u.id, summary: `${u.name} (${u.role})` });
  return u;
}

export async function listUsers() {
  return db.select({ u: schema.users, deptAr: schema.departments.nameAr, deptEn: schema.departments.nameEn }).from(schema.users)
    .leftJoin(schema.departments, eq(schema.departments.id, schema.users.departmentId)).orderBy(asc(schema.users.name));
}

export async function listDepartments() {
  return db.select().from(schema.departments).orderBy(asc(schema.departments.sortOrder));
}

export async function departmentWithAssistants(code: string) {
  const dept = await db.query.departments.findFirst({ where: eq(schema.departments.code, code as never), with: { assistants: true } });
  if (!dept) throw new AppError("NOT_FOUND");
  dept.assistants.sort((a, b) => a.sortOrder - b.sortOrder);
  return dept;
}

export async function toggleAssistant(actor: Actor, id: string, enabled: boolean) {
  ensure(actor, "settings:manage");
  await db.update(schema.assistants).set({ enabled }).where(eq(schema.assistants.id, id));
  await audit({ userId: actor.id, action: enabled ? "ENABLE" : "DISABLE", entityType: "assistant", entityId: id });
}

export async function listAudit(actor: Actor, f: { entityType?: string; userId?: string; from?: string; to?: string; q?: string } = {}) {
  ensure(actor, "audit:read");
  const conds = [];
  if (f.entityType) conds.push(eq(schema.auditLogs.entityType, f.entityType));
  if (f.userId) conds.push(eq(schema.auditLogs.userId, f.userId));
  if (f.from) conds.push(gte(schema.auditLogs.createdAt, new Date(f.from)));
  if (f.to) conds.push(lte(schema.auditLogs.createdAt, new Date(new Date(f.to).getTime() + 86_400_000)));
  if (f.q) conds.push(sql`${schema.auditLogs.summary} ilike ${"%" + f.q + "%"}`);
  return db.select({ a: schema.auditLogs, userName: schema.users.name }).from(schema.auditLogs)
    .leftJoin(schema.users, eq(schema.users.id, schema.auditLogs.userId))
    .where(and(...conds)).orderBy(desc(schema.auditLogs.createdAt)).limit(500);
}

export async function pendingApprovals(actor: Actor) {
  const rows = await db.select({ a: schema.approvals, requester: schema.users.name }).from(schema.approvals)
    .leftJoin(schema.users, eq(schema.users.id, schema.approvals.requestedById))
    .where(eq(schema.approvals.status, "PENDING")).orderBy(asc(schema.approvals.createdAt));
  const PERM: Record<string, Parameters<typeof ensure>[1]> = {
    QUOTE: "quotes:approve", INVOICE: "invoices:approve", MESSAGE: "messages:approve", CONTENT: "marketing:approve",
  };
  return rows.filter((r) => canDo(actor, PERM[r.a.entityType] ?? "management:view")
    && (actor.role === "SUPER_ADMIN" || !r.a.departmentId || r.a.departmentId === actor.departmentId || seesAll(actor)));
}

/* ───────────── Customer portal (token-based, read-only) ───────────── */

export async function portalData(token: string) {
  if (!token || token.length < 20) return null;
  const c = await db.query.customers.findFirst({ where: and(eq(schema.customers.portalToken, token), eq(schema.customers.portalEnabled, true)) });
  if (!c) return null;
  const [requests, bookings, invoices, documents] = await Promise.all([
    db.select({ id: schema.requests.id, code: schema.requests.code, title: schema.requests.title, stage: schema.requests.stage, status: schema.requests.status, destination: schema.requests.destination, departureDate: schema.requests.departureDate, returnDate: schema.requests.returnDate })
      .from(schema.requests).where(eq(schema.requests.customerId, c.id)).orderBy(desc(schema.requests.createdAt)),
    db.select({ id: schema.bookings.id, code: schema.bookings.code, type: schema.bookings.type, title: schema.bookings.title, status: schema.bookings.status, reference: schema.bookings.reference, serviceDate: schema.bookings.serviceDate, serviceEndDate: schema.bookings.serviceEndDate })
      .from(schema.bookings).where(and(eq(schema.bookings.customerId, c.id), sql`${schema.bookings.status} <> 'CANCELLED'`)).orderBy(asc(schema.bookings.serviceDate)),
    db.select().from(schema.invoices).where(and(eq(schema.invoices.customerId, c.id), sql`${schema.invoices.status} in ('ISSUED','PARTIALLY_PAID','PAID')`)).orderBy(desc(schema.invoices.issueDate)),
    db.select().from(schema.documents).where(and(eq(schema.documents.customerId, c.id), eq(schema.documents.visibleToCustomer, true))).orderBy(desc(schema.documents.createdAt)),
  ]);
  const due = invoices.reduce((s, i) => s + toCents(i.total) - toCents(i.amountPaid), 0);
  return {
    customer: { name: c.fullName, code: c.code },
    requests, bookings, documents: documents.map((d) => ({ id: d.id, type: d.type, fileName: d.fileName, createdAt: d.createdAt })),
    invoices: invoices.map((i) => ({ id: i.id, number: i.number, status: i.status, total: i.total, amountPaid: i.amountPaid, currency: i.currency, issueDate: i.issueDate, dueDate: i.dueDate })),
    dueCents: due,
  };
}

export async function portalDocument(token: string, docId: string) {
  const c = await db.query.customers.findFirst({ where: and(eq(schema.customers.portalToken, token), eq(schema.customers.portalEnabled, true)) });
  if (!c) return null;
  const d = await db.query.documents.findFirst({ where: and(eq(schema.documents.id, docId), eq(schema.documents.customerId, c.id), eq(schema.documents.visibleToCustomer, true)) });
  if (d) await audit({ actorLabel: `portal:${c.code}`, action: "PORTAL_DOWNLOAD", entityType: "document", entityId: d.id, customerId: c.id, summary: d.fileName });
  return d ?? null;
}
