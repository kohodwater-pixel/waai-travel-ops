import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { computeTotals, fromCents, toCents } from "@/lib/money";
import { AppError, ensure, seesAll, type Actor } from "./context";
import { getRequestForActor } from "./crm";
import { notifyOwnerOrManagers } from "./notify";

export const quoteItemInput = z.object({
  type: z.enum(["FLIGHT", "HOTEL", "TRANSPORT", "VISA", "TOUR", "INSURANCE", "OTHER"]).default("OTHER"),
  description: z.string().trim().min(1).max(500),
  quantity: z.coerce.number().positive().max(10000).default(1),
  unitPrice: z.coerce.number().nonnegative(),
  unitCost: z.coerce.number().nonnegative().default(0),
  supplierOfferId: z.string().uuid().optional().nullable(),
});

export const quoteInput = z.object({
  title: z.string().trim().min(2).max(200),
  currency: z.string().length(3).default("SAR"),
  discount: z.coerce.number().nonnegative().default(0),
  vatRate: z.coerce.number().min(0).max(100).default(15),
  validUntil: z.string().optional().nullable().transform((v) => v || null),
  terms: z.string().max(5000).optional().nullable(),
  notesForCustomer: z.string().max(5000).optional().nullable(),
  items: z.array(quoteItemInput).min(1),
});

const EDITABLE = ["DRAFT", "REJECTED"] as const;

function totalsOf(data: z.infer<typeof quoteInput>) {
  return computeTotals(data.items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice, unitCost: i.unitCost })), data.discount, data.vatRate);
}

export async function createQuote(actor: Actor, requestId: string, raw: z.input<typeof quoteInput>) {
  ensure(actor, "quotes:write");
  const req = await getRequestForActor(actor, requestId);
  const data = quoteInput.parse(raw);
  const t = totalsOf(data);
  return db.transaction(async (tx) => {
    const prev = await tx.select({ v: schema.quotes.version }).from(schema.quotes).where(eq(schema.quotes.requestId, requestId)).orderBy(desc(schema.quotes.version)).limit(1);
    const code = await nextCode("quote", tx);
    const [q] = await tx.insert(schema.quotes).values({
      code, requestId, customerId: req.customerId, version: (prev[0]?.v ?? 0) + 1, title: data.title, currency: data.currency,
      discount: String(data.discount), vatRate: String(data.vatRate), validUntil: data.validUntil, terms: data.terms ?? null,
      notesForCustomer: data.notesForCustomer ?? null, preparedById: actor.id, ...t,
    }).returning();
    await tx.insert(schema.quoteItems).values(data.items.map((i, idx) => ({
      quoteId: q.id, type: i.type, description: i.description, quantity: String(i.quantity), unitPrice: String(i.unitPrice),
      unitCost: String(i.unitCost), supplierOfferId: i.supplierOfferId ?? null, sortOrder: idx,
    })));
    await audit({ userId: actor.id, action: "CREATE", entityType: "quote", entityId: q.id, customerId: req.customerId, summary: `${q.code} v${q.version} — ${q.total} ${q.currency}`, after: q }, tx);
    return q;
  });
}

export async function updateQuote(actor: Actor, quoteId: string, raw: z.input<typeof quoteInput>) {
  ensure(actor, "quotes:write");
  const q = await getQuote(actor, quoteId);
  if (!EDITABLE.includes(q.status as never)) throw new AppError("QUOTE_LOCKED");
  const data = quoteInput.parse(raw);
  const t = totalsOf(data);
  return db.transaction(async (tx) => {
    const [after] = await tx.update(schema.quotes).set({
      title: data.title, currency: data.currency, discount: String(data.discount), vatRate: String(data.vatRate),
      validUntil: data.validUntil, terms: data.terms ?? null, notesForCustomer: data.notesForCustomer ?? null, ...t,
      status: "DRAFT", approvedById: null, approvedAt: null, updatedAt: new Date(),
    }).where(eq(schema.quotes.id, quoteId)).returning();
    await tx.delete(schema.quoteItems).where(eq(schema.quoteItems.quoteId, quoteId));
    await tx.insert(schema.quoteItems).values(data.items.map((i, idx) => ({
      quoteId, type: i.type, description: i.description, quantity: String(i.quantity), unitPrice: String(i.unitPrice),
      unitCost: String(i.unitCost), supplierOfferId: i.supplierOfferId ?? null, sortOrder: idx,
    })));
    await audit({ userId: actor.id, action: "UPDATE", entityType: "quote", entityId: quoteId, customerId: q.customerId, before: q, after }, tx);
    return after;
  });
}

export async function getQuote(actor: Actor, quoteId: string) {
  ensure(actor, "quotes:read");
  const q = await db.query.quotes.findFirst({ where: eq(schema.quotes.id, quoteId) });
  if (!q) throw new AppError("NOT_FOUND");
  await getRequestForActor(actor, q.requestId); // scope check
  return q;
}

export async function quoteWithItems(actor: Actor, quoteId: string) {
  const q = await getQuote(actor, quoteId);
  const items = await db.select().from(schema.quoteItems).where(eq(schema.quoteItems.quoteId, quoteId)).orderBy(asc(schema.quoteItems.sortOrder));
  return { ...q, items };
}

/** Sales assistant: build a quote draft from selected supplier offers with a margin. */
export async function draftQuoteFromOffers(actor: Actor, requestId: string, offerIds: string[], marginPct: number, title?: string) {
  ensure(actor, "quotes:write");
  const req = await getRequestForActor(actor, requestId);
  if (!offerIds.length) throw new AppError("NO_OFFERS_SELECTED");
  const offers = await db.select({ o: schema.supplierOffers, supplierName: schema.suppliers.name }).from(schema.supplierOffers)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
    .where(inArray(schema.supplierOffers.id, offerIds));
  const pax = Math.max(1, req.adults + req.children);
  const validUntil = offers.map((o) => o.o.validUntil).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0];
  const items = offers.map(({ o }) => {
    const costCents = toCents(o.price);
    const priceCents = Math.round(costCents * (1 + marginPct / 100));
    return {
      type: o.type, description: o.title + (o.details ? ` — ${o.details}` : ""), quantity: 1,
      unitPrice: Number(fromCents(priceCents)), unitCost: Number(fromCents(costCents)), supplierOfferId: o.id,
    };
  });
  const q = await createQuote(actor, requestId, {
    title: title ?? `عرض سعر ${req.destination ?? req.title} — ${pax} مسافر`,
    currency: req.currency, items,
    validUntil: validUntil ? validUntil.toISOString().slice(0, 10) : null,
    terms: "الأسعار خاضعة للتوفر حتى تأكيد الحجز وسداد الدفعة.",
  });
  await db.update(schema.supplierOffers).set({ status: "SELECTED" }).where(inArray(schema.supplierOffers.id, offerIds));
  return q;
}

export async function submitQuoteForApproval(actor: Actor, quoteId: string) {
  ensure(actor, "quotes:write");
  const q = await getQuote(actor, quoteId);
  if (!EDITABLE.includes(q.status as never)) throw new AppError("QUOTE_NOT_DRAFT");
  const req = await db.query.requests.findFirst({ where: eq(schema.requests.id, q.requestId) });
  await db.transaction(async (tx) => {
    await tx.update(schema.quotes).set({ status: "PENDING_APPROVAL", updatedAt: new Date() }).where(eq(schema.quotes.id, quoteId));
    await tx.insert(schema.approvals).values({
      entityType: "QUOTE", entityId: quoteId, title: `اعتماد عرض السعر ${q.code} — ${q.total} ${q.currency}`,
      requiredRole: "DEPT_MANAGER", departmentId: req?.departmentId ?? null, requestedById: actor.id,
    });
    await audit({ userId: actor.id, action: "SUBMIT_APPROVAL", entityType: "quote", entityId: quoteId, customerId: q.customerId, summary: q.code }, tx);
  });
  await notifyOwnerOrManagers(null, req?.departmentId ?? null, {
    type: "APPROVAL_NEEDED", severity: "WARNING", title: `عرض سعر بانتظار الاعتماد: ${q.code}`,
    entityType: "quote", entityId: quoteId, link: `/approvals`, dedupeKey: `approve:quote:${quoteId}:${Date.now()}`,
  });
}

export async function decideQuote(actor: Actor, quoteId: string, approve: boolean, comment?: string) {
  ensure(actor, "quotes:approve");
  const q = await getQuote(actor, quoteId);
  if (q.status !== "PENDING_APPROVAL") throw new AppError("QUOTE_NOT_PENDING");
  if (q.preparedById === actor.id && actor.role !== "SUPER_ADMIN") throw new AppError("CANNOT_APPROVE_OWN");
  await db.transaction(async (tx) => {
    await tx.update(schema.quotes).set({
      status: approve ? "APPROVED" : "REJECTED", approvedById: approve ? actor.id : null, approvedAt: approve ? new Date() : null, updatedAt: new Date(),
    }).where(eq(schema.quotes.id, quoteId));
    await tx.update(schema.approvals).set({ status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), comment: comment ?? null })
      .where(and(eq(schema.approvals.entityType, "QUOTE"), eq(schema.approvals.entityId, quoteId), eq(schema.approvals.status, "PENDING")));
    await audit({ userId: actor.id, action: approve ? "APPROVE" : "REJECT", entityType: "quote", entityId: quoteId, customerId: q.customerId, summary: `${q.code}${comment ? `: ${comment}` : ""}` }, tx);
  });
  if (q.preparedById) {
    await notifyOwnerOrManagers(q.preparedById, null, {
      type: approve ? "QUOTE_APPROVED" : "QUOTE_REJECTED", title: `${approve ? "تم اعتماد" : "تم رفض"} عرض السعر ${q.code}`, body: comment,
      entityType: "quote", entityId: quoteId, link: `/requests/${q.requestId}`,
    });
  }
}

/** Records the customer's answer (accepted / rejected). Accepting moves the request to CUSTOMER_ACCEPTED when it is in review. */
export async function recordCustomerResponse(actor: Actor, quoteId: string, accepted: boolean, note?: string) {
  ensure(actor, "quotes:write");
  const q = await getQuote(actor, quoteId);
  if (!["APPROVED", "SENT"].includes(q.status)) throw new AppError("QUOTE_NOT_SENT");
  await db.transaction(async (tx) => {
    await tx.update(schema.quotes).set({ status: accepted ? "ACCEPTED" : "REJECTED", respondedAt: new Date(), updatedAt: new Date() }).where(eq(schema.quotes.id, quoteId));
    if (accepted) {
      // other open versions of this request become obsolete
      await tx.update(schema.quotes).set({ status: "EXPIRED" })
        .where(and(eq(schema.quotes.requestId, q.requestId), inArray(schema.quotes.status, ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT"])));
    }
    await audit({ userId: actor.id, action: accepted ? "CUSTOMER_ACCEPTED" : "CUSTOMER_REJECTED", entityType: "quote", entityId: quoteId, customerId: q.customerId, summary: `${q.code}${note ? `: ${note}` : ""}` }, tx);
  });
}

export async function markQuoteSent(quoteId: string, exec: typeof db = db) {
  await exec.update(schema.quotes).set({ status: "SENT", sentAt: new Date(), updatedAt: new Date() })
    .where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.status, "APPROVED")));
}

export async function listQuotes(actor: Actor, opts: { status?: string } = {}) {
  ensure(actor, "quotes:read");
  const rows = await db.select({ q: schema.quotes, customerName: schema.customers.fullName, requestCode: schema.requests.code, requestAssignee: schema.requests.assigneeId, requestDept: schema.requests.departmentId, requestCreator: schema.requests.createdById })
    .from(schema.quotes)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.quotes.customerId))
    .innerJoin(schema.requests, eq(schema.requests.id, schema.quotes.requestId))
    .where(opts.status ? eq(schema.quotes.status, opts.status as never) : undefined)
    .orderBy(desc(schema.quotes.updatedAt)).limit(300);
  return rows.filter((r) => seesAll(actor) || r.requestAssignee === actor.id || r.requestCreator === actor.id || (actor.departmentId && r.requestDept === actor.departmentId));
}
