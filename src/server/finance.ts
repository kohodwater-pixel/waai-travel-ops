import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { computeTotals, fromCents, toCents } from "@/lib/money";
import { AppError, assertCustomerVisible, deptIdByCode, ensure, type Actor } from "./context";
import { getRequestForActor } from "./crm";
import { notifyOwnerOrManagers } from "./notify";

/* ───────────── Invoices ───────────── */

export const invoiceInput = z.object({
  customerId: z.string().uuid(),
  requestId: z.string().uuid().optional().nullable(),
  currency: z.string().length(3).default("SAR"),
  vatRate: z.coerce.number().min(0).max(100).default(15),
  dueDate: z.string().optional().nullable().transform((v) => v || null),
  notes: z.string().max(5000).optional().nullable(),
  items: z.array(z.object({
    description: z.string().trim().min(1).max(500),
    quantity: z.coerce.number().positive().default(1),
    unitPrice: z.coerce.number(), // negative allowed for discount lines
    bookingId: z.string().uuid().optional().nullable(),
  })).min(1),
});

export async function createInvoice(actor: Actor, raw: z.input<typeof invoiceInput>, quoteId?: string | null) {
  ensure(actor, "invoices:write");
  const d = invoiceInput.parse(raw);
  await assertCustomerVisible(actor, d.customerId);
  if (d.requestId) await getRequestForActor(actor, d.requestId);
  const t = computeTotals(d.items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice })), 0, d.vatRate);
  if (toCents(t.total) <= 0) throw new AppError("INVOICE_TOTAL_MUST_BE_POSITIVE");
  return db.transaction(async (tx) => {
    const number = await nextCode("invoice", tx);
    const [inv] = await tx.insert(schema.invoices).values({
      number, customerId: d.customerId, requestId: d.requestId ?? null, quoteId: quoteId ?? null, currency: d.currency,
      subtotal: t.subtotal, vatAmount: t.vatAmount, total: t.total, dueDate: d.dueDate, notes: d.notes ?? null, preparedById: actor.id,
    }).returning();
    await tx.insert(schema.invoiceItems).values(d.items.map((i, idx) => ({
      invoiceId: inv.id, description: i.description, quantity: String(i.quantity), unitPrice: String(i.unitPrice), bookingId: i.bookingId ?? null, sortOrder: idx,
    })));
    await audit({ userId: actor.id, action: "CREATE", entityType: "invoice", entityId: inv.id, customerId: d.customerId, summary: `${inv.number} ${inv.total} ${inv.currency}`, after: inv }, tx);
    return inv;
  });
}

/** Finance assistant #1: invoice draft from the accepted quote of a request. */
export async function draftInvoiceFromQuote(actor: Actor, requestId: string) {
  ensure(actor, "invoices:write");
  const req = await getRequestForActor(actor, requestId);
  const q = await db.query.quotes.findFirst({ where: and(eq(schema.quotes.requestId, requestId), eq(schema.quotes.status, "ACCEPTED")) });
  if (!q) throw new AppError("NEEDS_ACCEPTED_QUOTE");
  const existing = await db.query.invoices.findFirst({ where: and(eq(schema.invoices.quoteId, q.id), sql`${schema.invoices.status} <> 'VOID'`) });
  if (existing) throw new AppError("INVOICE_EXISTS");
  const items = await db.select().from(schema.quoteItems).where(eq(schema.quoteItems.quoteId, q.id)).orderBy(asc(schema.quoteItems.sortOrder));
  const discount = Number(q.discount);
  const lines = items.map((i) => ({ description: i.description, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice) }));
  if (discount > 0) lines.push({ description: "خصم", quantity: 1, unitPrice: -discount });
  const inv = await createInvoice(actor, {
    customerId: req.customerId, requestId, currency: q.currency, vatRate: Number(q.vatRate), dueDate: req.departureDate ?? null, items: lines,
  }, q.id);
  return db.query.invoices.findFirst({ where: eq(schema.invoices.id, inv.id) });
}

export async function getInvoice(actor: Actor, id: string) {
  ensure(actor, "finance:read");
  const inv = await db.query.invoices.findFirst({ where: eq(schema.invoices.id, id), with: { items: true, customer: true } });
  if (!inv) throw new AppError("NOT_FOUND");
  return inv;
}

export async function submitInvoice(actor: Actor, id: string) {
  ensure(actor, "invoices:write");
  const inv = await getInvoice(actor, id);
  if (inv.status !== "DRAFT") throw new AppError("INVOICE_NOT_DRAFT");
  const fin = await deptIdByCode("FINANCE");
  await db.update(schema.invoices).set({ status: "PENDING_APPROVAL", updatedAt: new Date() }).where(eq(schema.invoices.id, id));
  await db.insert(schema.approvals).values({ entityType: "INVOICE", entityId: id, title: `اعتماد الفاتورة ${inv.number} — ${inv.total} ${inv.currency}`, requiredRole: "DEPT_MANAGER", departmentId: fin, requestedById: actor.id });
  await audit({ userId: actor.id, action: "SUBMIT_APPROVAL", entityType: "invoice", entityId: id, customerId: inv.customerId, summary: inv.number });
  await notifyOwnerOrManagers(null, fin, { type: "APPROVAL_NEEDED", severity: "WARNING", title: `فاتورة بانتظار الاعتماد: ${inv.number}`, entityType: "invoice", entityId: id, link: "/approvals", dedupeKey: `approve:inv:${id}` });
}

export async function decideInvoice(actor: Actor, id: string, approve: boolean, comment?: string) {
  ensure(actor, "invoices:approve");
  const inv = await getInvoice(actor, id);
  if (inv.status !== "PENDING_APPROVAL") throw new AppError("INVOICE_NOT_PENDING");
  if (inv.preparedById === actor.id && actor.role !== "SUPER_ADMIN") throw new AppError("CANNOT_APPROVE_OWN");
  const paid = toCents(inv.amountPaid), total = toCents(inv.total);
  await db.transaction(async (tx) => {
    await tx.update(schema.invoices).set(approve
      ? { status: paid >= total && total > 0 ? "PAID" : paid > 0 ? "PARTIALLY_PAID" : "ISSUED", issueDate: new Date().toISOString().slice(0, 10), approvedById: actor.id, approvedAt: new Date(), updatedAt: new Date() }
      : { status: "DRAFT", updatedAt: new Date() }).where(eq(schema.invoices.id, id));
    await tx.update(schema.approvals).set({ status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), comment: comment ?? null })
      .where(and(eq(schema.approvals.entityType, "INVOICE"), eq(schema.approvals.entityId, id), eq(schema.approvals.status, "PENDING")));
    await audit({ userId: actor.id, action: approve ? "APPROVE" : "REJECT", entityType: "invoice", entityId: id, customerId: inv.customerId, summary: `${inv.number}${comment ? `: ${comment}` : ""}` }, tx);
  });
}

export async function voidInvoice(actor: Actor, id: string, reason: string) {
  ensure(actor, "invoices:approve");
  const inv = await getInvoice(actor, id);
  if (toCents(inv.amountPaid) > 0) throw new AppError("INVOICE_HAS_PAYMENTS");
  await db.update(schema.invoices).set({ status: "VOID", updatedAt: new Date() }).where(eq(schema.invoices.id, id));
  await audit({ userId: actor.id, action: "VOID", entityType: "invoice", entityId: id, customerId: inv.customerId, summary: `${inv.number}: ${reason}` });
}

export async function listInvoices(actor: Actor, opts: { status?: string; customerId?: string } = {}) {
  ensure(actor, "finance:read");
  const conds = [];
  if (opts.status) conds.push(eq(schema.invoices.status, opts.status as never));
  if (opts.customerId) conds.push(eq(schema.invoices.customerId, opts.customerId));
  return db.select({ inv: schema.invoices, customerName: schema.customers.fullName }).from(schema.invoices)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.invoices.customerId))
    .where(and(...conds)).orderBy(desc(schema.invoices.createdAt)).limit(500);
}

/* ───────────── Payments ───────────── */

export const paymentInput = z.object({
  payerName: z.string().trim().min(2).max(200),
  customerId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  amount: z.coerce.number().positive(),
  currency: z.string().length(3).default("SAR"),
  method: z.enum(["BANK_TRANSFER", "CASH", "CARD", "ONLINE", "OTHER"]).default("BANK_TRANSFER"),
  receivedAt: z.string().min(8).transform((v) => new Date(v)),
  reference: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
  bankAccount: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
  notes: z.string().max(2000).optional().nullable(),
});

export async function recordPayment(actor: Actor, raw: z.input<typeof paymentInput>) {
  ensure(actor, "payments:write");
  const d = paymentInput.parse(raw);
  if (d.reference) {
    const dup = await db.query.payments.findFirst({ where: and(eq(schema.payments.reference, d.reference), eq(schema.payments.amount, String(d.amount))) });
    if (dup) throw new AppError("DUPLICATE_PAYMENT", { paymentId: dup.id });
  }
  const [p] = await db.insert(schema.payments).values({ ...d, amount: String(d.amount), notes: d.notes ?? null, recordedById: actor.id }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "payment", entityId: p.id, customerId: p.customerId, summary: `${p.payerName} ${p.amount} ${p.currency}`, after: p });
  return p;
}

export async function paymentBalance(paymentId: string) {
  const p = await db.query.payments.findFirst({ where: eq(schema.payments.id, paymentId) });
  if (!p) throw new AppError("NOT_FOUND");
  const r = await db.execute<{ s: string }>(sql`select coalesce(sum(amount),0)::text s from payment_allocations where payment_id = ${paymentId}`);
  return { payment: p, allocatedCents: toCents(r.rows[0].s), unallocatedCents: toCents(p.amount) - toCents(r.rows[0].s) };
}

/** Links (part of) a received payment to an issued invoice and updates its paid status. */
export async function allocatePayment(actor: Actor, paymentId: string, invoiceId: string, amount: number) {
  ensure(actor, "payments:allocate");
  const amtCents = toCents(amount);
  if (amtCents <= 0) throw new AppError("INVALID_AMOUNT");
  return db.transaction(async (tx) => {
    // lock rows to prevent double allocation
    await tx.execute(sql`select id from payments where id = ${paymentId} for update`);
    await tx.execute(sql`select id from invoices where id = ${invoiceId} for update`);
    const p = await tx.query.payments.findFirst({ where: eq(schema.payments.id, paymentId) });
    const inv = await tx.query.invoices.findFirst({ where: eq(schema.invoices.id, invoiceId) });
    if (!p || !inv) throw new AppError("NOT_FOUND");
    if (!["ISSUED", "PARTIALLY_PAID"].includes(inv.status)) throw new AppError("INVOICE_NOT_PAYABLE");
    if (p.currency !== inv.currency) throw new AppError("CURRENCY_MISMATCH");
    const used = await tx.execute<{ s: string }>(sql`select coalesce(sum(amount),0)::text s from payment_allocations where payment_id = ${paymentId}`);
    const free = toCents(p.amount) - toCents(used.rows[0].s);
    const due = toCents(inv.total) - toCents(inv.amountPaid);
    if (amtCents > free) throw new AppError("EXCEEDS_PAYMENT_BALANCE", { free: fromCents(free) });
    if (amtCents > due) throw new AppError("EXCEEDS_INVOICE_DUE", { due: fromCents(due) });
    await tx.insert(schema.paymentAllocations).values({ paymentId, invoiceId, amount: fromCents(amtCents), allocatedById: actor.id });
    const newPaid = toCents(inv.amountPaid) + amtCents;
    await tx.update(schema.invoices).set({
      amountPaid: fromCents(newPaid), status: newPaid >= toCents(inv.total) ? "PAID" : "PARTIALLY_PAID", updatedAt: new Date(),
    }).where(eq(schema.invoices.id, invoiceId));
    if (!p.customerId) await tx.update(schema.payments).set({ customerId: inv.customerId }).where(eq(schema.payments.id, paymentId));
    await audit({ userId: actor.id, action: "ALLOCATE", entityType: "invoice", entityId: invoiceId, customerId: inv.customerId, summary: `${fromCents(amtCents)} ${inv.currency} من ${p.payerName} → ${inv.number}` }, tx);
    return { invoiceStatus: newPaid >= toCents(inv.total) ? "PAID" : "PARTIALLY_PAID", remainingCents: due - amtCents };
  });
}

export async function unallocate(actor: Actor, allocationId: string) {
  ensure(actor, "payments:allocate");
  return db.transaction(async (tx) => {
    const a = await tx.query.paymentAllocations.findFirst({ where: eq(schema.paymentAllocations.id, allocationId) });
    if (!a) throw new AppError("NOT_FOUND");
    const inv = await tx.query.invoices.findFirst({ where: eq(schema.invoices.id, a.invoiceId) });
    await tx.delete(schema.paymentAllocations).where(eq(schema.paymentAllocations.id, allocationId));
    const paid = toCents(inv!.amountPaid) - toCents(a.amount);
    await tx.update(schema.invoices).set({ amountPaid: fromCents(paid), status: paid <= 0 ? "ISSUED" : "PARTIALLY_PAID" }).where(eq(schema.invoices.id, a.invoiceId));
    await audit({ userId: actor.id, action: "UNALLOCATE", entityType: "invoice", entityId: a.invoiceId, customerId: inv!.customerId, summary: `-${a.amount}` }, tx);
  });
}

/** Normalises Latin/Arabic names for fuzzy matching (drops titles like MR/MME/MLLE). */
export function normName(s: string) {
  return s.toLowerCase().replace(/\b(mr|mrs|ms|mme|mlle|m|miss|dr)\.?\b/g, " ").replace(/[^a-z\u0600-\u06ff\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);
}

/** Finance assistant #2: suggests which open invoices each unallocated payment most likely belongs to. */
export async function suggestMatches(actor: Actor) {
  ensure(actor, "payments:allocate");
  const pays = await db.execute<{ id: string; payer_name: string; amount: string; currency: string; customer_id: string | null; received_at: Date; free: string }>(sql`
    select p.id, p.payer_name, p.amount::text, p.currency, p.customer_id, p.received_at,
      (p.amount - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id),0))::text free
    from payments p order by p.received_at desc limit 300`);
  const open = await db.select({ inv: schema.invoices, customerName: schema.customers.fullName, customerId: schema.customers.id })
    .from(schema.invoices).innerJoin(schema.customers, eq(schema.customers.id, schema.invoices.customerId))
    .where(inArray(schema.invoices.status, ["ISSUED", "PARTIALLY_PAID"]));
  const travelers = await db.select().from(schema.travelers);
  const out = [];
  for (const p of pays.rows) {
    const free = toCents(p.free);
    if (free <= 0) continue;
    const pw = new Set(normName(p.payer_name));
    const cands = open.filter((o) => o.inv.currency === p.currency).map((o) => {
      const due = toCents(o.inv.total) - toCents(o.inv.amountPaid);
      const names = [o.customerName, ...travelers.filter((t) => t.customerId === o.customerId).map((t) => t.fullName)];
      const nameScore = Math.max(...names.map((n) => { const w = normName(n); return w.length ? w.filter((x) => pw.has(x)).length / w.length : 0; }));
      let score = nameScore * 60;
      if (p.customer_id && p.customer_id === o.customerId) score += 30;
      if (free === due) score += 25; else if (free < due) score += 10;
      return { invoiceId: o.inv.id, number: o.inv.number, customerName: o.customerName, dueCents: due, score: Math.round(score) };
    }).filter((c) => c.score >= 30).sort((a, b) => b.score - a.score).slice(0, 3);
    out.push({ paymentId: p.id, payerName: p.payer_name, freeCents: free, currency: p.currency, receivedAt: p.received_at, candidates: cands });
  }
  return out;
}

/** Finance assistant #3: what each customer still owes. */
export async function receivables(actor: Actor) {
  ensure(actor, "finance:read");
  const r = await db.execute<{ customer_id: string; full_name: string; code: string; invoices: number; total: string; paid: string; due: string; overdue: string; next_due: string | null }>(sql`
    select c.id customer_id, c.full_name, c.code, count(i.*)::int invoices,
      sum(i.total)::text total, sum(i.amount_paid)::text paid, sum(i.total - i.amount_paid)::text due,
      sum(case when i.due_date < current_date then i.total - i.amount_paid else 0 end)::text overdue,
      min(i.due_date)::text next_due
    from invoices i join customers c on c.id = i.customer_id
    where i.status in ('ISSUED','PARTIALLY_PAID')
    group by c.id order by sum(i.total - i.amount_paid) desc`);
  return r.rows;
}

export async function listPayments(actor: Actor) {
  ensure(actor, "finance:read");
  const r = await db.execute<{ id: string; payer_name: string; amount: string; currency: string; method: string; received_at: Date; reference: string | null; customer_name: string | null; customer_id: string | null; allocated: string }>(sql`
    select p.id, p.payer_name, p.amount::text, p.currency, p.method, p.received_at, p.reference, c.full_name customer_name, p.customer_id,
      coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id),0)::text allocated
    from payments p left join customers c on c.id = p.customer_id order by p.received_at desc limit 500`);
  return r.rows;
}

export const expenseInput = z.object({
  description: z.string().trim().min(2).max(300),
  amount: z.coerce.number().positive(),
  currency: z.string().length(3).default("SAR"),
  paidAt: z.string().min(8).transform((v) => new Date(v)),
  supplierId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  requestId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
});

export async function recordExpense(actor: Actor, raw: z.input<typeof expenseInput>) {
  ensure(actor, "payments:write");
  const d = expenseInput.parse(raw);
  const [e] = await db.insert(schema.expenses).values({ ...d, amount: String(d.amount), recordedById: actor.id }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "expense", entityId: e.id, summary: `${e.description} ${e.amount}` });
  return e;
}
