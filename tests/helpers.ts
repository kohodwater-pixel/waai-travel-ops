import { sql, eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db, schema } from "@/db";
import { seed } from "@/db/seed";
import type { Actor } from "@/server/context";
import type { Role } from "@/lib/rbac";

export async function resetDb() {
  await db.execute(sql`truncate table audit_logs, notifications, approvals, outbound_messages, content_items, knowledge_articles,
    inquiries, expenses, payment_allocations, payments, invoice_items, invoices, documents, bookings, supplier_offers, suppliers,
    quote_items, quotes, tasks, stage_history, requests, notes, interactions, travelers, customers, users, assistants, departments,
    integration_settings, counters restart identity cascade`);
  await seed();
}

export async function makeUser(role: Role, deptCode: string | null, name: string = role): Promise<Actor> {
  const dept = deptCode ? await db.query.departments.findFirst({ where: eq(schema.departments.code, deptCode as never) }) : null;
  const [u] = await db.insert(schema.users).values({
    email: `${name.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}@test.local`, name, role,
    departmentId: dept?.id ?? null, passwordHash: await bcrypt.hash("x", 4),
  }).returning();
  return { id: u.id, name: u.name, role: u.role, departmentId: u.departmentId, deptCode: dept?.code ?? null };
}
