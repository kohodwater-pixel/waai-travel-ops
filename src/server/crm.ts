import { and, desc, eq, ilike, or, sql, inArray } from "drizzle-orm";
import { randomBytes } from "crypto";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { STAGES, STAGE_OWNER, STAGE_TASKS, transitionBlockers, type Stage } from "@/lib/workflow";
import { toCents } from "@/lib/money";
import { AppError, assertCustomerVisible, deptIdByCode, ensure, requestScope, seesAll, type Actor } from "./context";
import { notifyOwnerOrManagers } from "./notify";
import { analyzeRequestText } from "./assistants/sales";

/* ───────────── Customers ───────────── */

const optStr = z.string().trim().max(500).optional().transform((v) => (v ? v : null));

export const customerInput = z.object({
  fullName: z.string().trim().min(2).max(200),
  type: z.enum(["INDIVIDUAL", "COMPANY", "GROUP"]).default("INDIVIDUAL"),
  email: z.string().trim().email().optional().or(z.literal("")).transform((v) => (v ? v.toLowerCase() : null)),
  phone: optStr, whatsapp: optStr, nationality: optStr, city: optStr, passportNumber: optStr,
  passportExpiry: optStr, source: optStr,
  tags: z.array(z.string().trim().min(1)).default([]),
  ownerId: z.string().uuid().optional().nullable(),
});

export async function createCustomer(actor: Actor, raw: z.input<typeof customerInput>) {
  ensure(actor, "customers:write");
  const data = customerInput.parse(raw);
  return db.transaction(async (tx) => {
    const code = await nextCode("customer", tx);
    const [c] = await tx.insert(schema.customers).values({ ...data, code, ownerId: data.ownerId ?? actor.id }).returning();
    await audit({ userId: actor.id, action: "CREATE", entityType: "customer", entityId: c.id, customerId: c.id, summary: `${c.code} ${c.fullName}`, after: c }, tx);
    return c;
  });
}

export async function updateCustomer(actor: Actor, id: string, raw: z.input<typeof customerInput>) {
  ensure(actor, "customers:write");
  await assertCustomerVisible(actor, id);
  const data = customerInput.parse(raw);
  return db.transaction(async (tx) => {
    const before = await tx.query.customers.findFirst({ where: eq(schema.customers.id, id) });
    if (!before) throw new AppError("NOT_FOUND");
    const [after] = await tx.update(schema.customers).set({ ...data, ownerId: data.ownerId ?? before.ownerId, updatedAt: new Date() })
      .where(eq(schema.customers.id, id)).returning();
    await audit({ userId: actor.id, action: "UPDATE", entityType: "customer", entityId: id, customerId: id, before, after }, tx);
    return after;
  });
}

export async function listCustomers(actor: Actor, opts: { q?: string; limit?: number; offset?: number } = {}) {
  ensure(actor, "customers:read");
  const conds = [];
  if (opts.q) {
    const q = `%${opts.q}%`;
    conds.push(or(ilike(schema.customers.fullName, q), ilike(schema.customers.code, q), ilike(schema.customers.phone, q),
      ilike(schema.customers.email, q), ilike(schema.customers.passportNumber, q)));
  }
  if (!seesAll(actor)) {
    const visibleReqCustomers = db.select({ id: schema.requests.customerId }).from(schema.requests).where(requestScope(actor));
    conds.push(or(eq(schema.customers.ownerId, actor.id), inArray(schema.customers.id, visibleReqCustomers)));
  }
  return db.select().from(schema.customers).where(and(...conds))
    .orderBy(desc(schema.customers.createdAt)).limit(opts.limit ?? 50).offset(opts.offset ?? 0);
}

export async function setPortalAccess(actor: Actor, customerId: string, enabled: boolean) {
  ensure(actor, "customers:write");
  await assertCustomerVisible(actor, customerId);
  const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, customerId) });
  if (!c) throw new AppError("NOT_FOUND");
  const token = enabled ? c.portalToken ?? randomBytes(24).toString("base64url") : c.portalToken;
  await db.update(schema.customers).set({ portalEnabled: enabled, portalToken: token }).where(eq(schema.customers.id, customerId));
  await audit({ userId: actor.id, action: enabled ? "PORTAL_ENABLE" : "PORTAL_DISABLE", entityType: "customer", entityId: customerId, customerId });
  return token;
}

export async function rotatePortalToken(actor: Actor, customerId: string) {
  ensure(actor, "customers:write");
  await assertCustomerVisible(actor, customerId);
  const token = randomBytes(24).toString("base64url");
  await db.update(schema.customers).set({ portalToken: token }).where(eq(schema.customers.id, customerId));
  await audit({ userId: actor.id, action: "PORTAL_ROTATE", entityType: "customer", entityId: customerId, customerId });
  return token;
}

export const travelerInput = z.object({
  fullName: z.string().trim().min(2), passportNumber: optStr, passportExpiry: optStr, nationality: optStr, birthDate: optStr,
});

export async function addTraveler(actor: Actor, customerId: string, raw: z.input<typeof travelerInput>) {
  ensure(actor, "customers:write");
  await assertCustomerVisible(actor, customerId);
  const data = travelerInput.parse(raw);
  const [t] = await db.insert(schema.travelers).values({ ...data, customerId }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "traveler", entityId: t.id, customerId, summary: t.fullName, after: t });
  return t;
}

export async function removeTraveler(actor: Actor, travelerId: string) {
  ensure(actor, "customers:write");
  const t = await db.query.travelers.findFirst({ where: eq(schema.travelers.id, travelerId) });
  if (!t) throw new AppError("NOT_FOUND");
  await assertCustomerVisible(actor, t.customerId);
  await db.delete(schema.travelers).where(eq(schema.travelers.id, travelerId));
  await audit({ userId: actor.id, action: "DELETE", entityType: "traveler", entityId: travelerId, customerId: t.customerId, summary: t.fullName, before: t });
}

export const interactionInput = z.object({
  type: z.enum(["CALL", "EMAIL", "WHATSAPP", "MEETING", "NOTE", "SMS"]),
  direction: z.enum(["IN", "OUT"]).default("OUT"),
  subject: optStr,
  body: z.string().trim().min(1).max(5000),
  requestId: z.string().uuid().optional().nullable(),
});

export async function logInteraction(actor: Actor, customerId: string, raw: z.input<typeof interactionInput>) {
  ensure(actor, "customers:read");
  await assertCustomerVisible(actor, customerId);
  const data = interactionInput.parse(raw);
  const [i] = await db.insert(schema.interactions).values({ ...data, customerId, userId: actor.id }).returning();
  if (data.requestId) {
    await db.update(schema.requests).set({ lastCustomerContactAt: new Date() }).where(eq(schema.requests.id, data.requestId));
  }
  await audit({ userId: actor.id, action: "LOG_INTERACTION", entityType: "customer", entityId: customerId, customerId, summary: `${data.type}: ${data.subject ?? data.body.slice(0, 60)}` });
  return i;
}

export async function addNote(actor: Actor, input: { customerId?: string | null; requestId?: string | null; body: string }) {
  ensure(actor, "customers:read");
  const body = z.string().trim().min(1).max(5000).parse(input.body);
  let customerId = input.customerId ?? null;
  if (input.requestId) {
    const r = await getRequestForActor(actor, input.requestId);
    customerId = r.customerId;
  }
  if (!customerId) throw new AppError("NOTE_TARGET_REQUIRED");
  await assertCustomerVisible(actor, customerId);
  const [n] = await db.insert(schema.notes).values({ body, customerId, requestId: input.requestId ?? null, userId: actor.id }).returning();
  await audit({ userId: actor.id, action: "ADD_NOTE", entityType: input.requestId ? "request" : "customer", entityId: input.requestId ?? customerId, customerId, summary: body.slice(0, 80) });
  return n;
}

/* ───────────── Requests ───────────── */

export const requestInput = z.object({
  customerId: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  description: optStr,
  destination: optStr,
  departureDate: optStr,
  returnDate: optStr,
  adults: z.coerce.number().int().min(0).max(500).default(1),
  children: z.coerce.number().int().min(0).max(500).default(0),
  infants: z.coerce.number().int().min(0).max(500).default(0),
  budget: z.union([z.coerce.number().nonnegative(), z.literal("")]).optional().transform((v) => (v === "" || v == null ? null : String(v))),
  currency: z.string().length(3).default("SAR"),
  services: z.array(z.enum(["FLIGHT", "HOTEL", "TRANSPORT", "VISA", "TOUR", "INSURANCE", "OTHER"])).default([]),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  assigneeId: z.string().uuid().optional().nullable(),
  source: optStr,
});

export async function createRequest(actor: Actor, raw: z.input<typeof requestInput>) {
  ensure(actor, "requests:write");
  const data = requestInput.parse(raw);
  await assertCustomerVisible(actor, data.customerId);
  const analysis = analyzeRequestText([data.title, data.description ?? ""].join("\n"), data);
  const salesDept = await deptIdByCode("SALES");
  const r = await db.transaction(async (tx) => {
    const code = await nextCode("request", tx);
    const [r] = await tx.insert(schema.requests).values({
      ...data, code, analysis, departmentId: salesDept, assigneeId: data.assigneeId ?? actor.id, createdById: actor.id,
    }).returning();
    await tx.insert(schema.stageHistory).values({ requestId: r.id, stage: "QUOTE_REQUESTED", userId: actor.id });
    await createStageTasks(tx, r, "QUOTE_REQUESTED", actor.id);
    await audit({ userId: actor.id, action: "CREATE", entityType: "request", entityId: r.id, customerId: r.customerId, summary: `${r.code} ${r.title}`, after: r }, tx);
    return r;
  });
  if (r.assigneeId && r.assigneeId !== actor.id) {
    await notifyOwnerOrManagers(r.assigneeId, salesDept, {
      type: "REQUEST_ASSIGNED", title: `طلب جديد مسند إليك: ${r.code}`, body: r.title, entityType: "request", entityId: r.id, link: `/requests/${r.id}`,
    });
  }
  return r;
}

export async function updateRequest(actor: Actor, id: string, raw: Partial<z.input<typeof requestInput>>) {
  ensure(actor, "requests:write");
  const before = await getRequestForActor(actor, id);
  const data = requestInput.partial().parse(raw);
  const analysis = analyzeRequestText([data.title ?? before.title, data.description ?? before.description ?? ""].join("\n"), { ...before, ...data } as never);
  const [after] = await db.update(schema.requests).set({ ...data, analysis, updatedAt: new Date() }).where(eq(schema.requests.id, id)).returning();
  await audit({ userId: actor.id, action: "UPDATE", entityType: "request", entityId: id, customerId: before.customerId, before, after });
  if (data.assigneeId && data.assigneeId !== before.assigneeId) {
    await notifyOwnerOrManagers(data.assigneeId, after.departmentId, {
      type: "REQUEST_ASSIGNED", title: `طلب مسند إليك: ${after.code}`, body: after.title, entityType: "request", entityId: id, link: `/requests/${id}`,
    });
  }
  return after;
}

export async function getRequestForActor(actor: Actor, id: string) {
  ensure(actor, "requests:read");
  const scope = requestScope(actor);
  const [r] = await db.select().from(schema.requests).where(and(eq(schema.requests.id, id), scope)).limit(1);
  if (!r) throw new AppError("NOT_FOUND");
  return r;
}

export async function listRequests(actor: Actor, opts: { stage?: Stage; status?: string; q?: string; assigneeId?: string; customerId?: string; limit?: number } = {}) {
  ensure(actor, "requests:read");
  const conds = [requestScope(actor)];
  if (opts.stage) conds.push(eq(schema.requests.stage, opts.stage));
  if (opts.status) conds.push(eq(schema.requests.status, opts.status as never));
  if (opts.assigneeId) conds.push(eq(schema.requests.assigneeId, opts.assigneeId));
  if (opts.customerId) conds.push(eq(schema.requests.customerId, opts.customerId));
  if (opts.q) conds.push(or(ilike(schema.requests.title, `%${opts.q}%`), ilike(schema.requests.code, `%${opts.q}%`), ilike(schema.requests.destination, `%${opts.q}%`)));
  return db.select({
    r: schema.requests, customerName: schema.customers.fullName, assigneeName: schema.users.name,
  }).from(schema.requests)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.requests.customerId))
    .leftJoin(schema.users, eq(schema.users.id, schema.requests.assigneeId))
    .where(and(...conds)).orderBy(desc(schema.requests.updatedAt)).limit(opts.limit ?? 200);
}

async function createStageTasks(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], r: typeof schema.requests.$inferSelect, stage: Stage, actorId: string) {
  const deptId = await deptIdByCode(STAGE_OWNER[stage]);
  const now = Date.now();
  for (const [i, t] of STAGE_TASKS[stage].entries()) {
    await tx.insert(schema.tasks).values({
      title: `${t.ar} — ${r.code}`,
      dueAt: new Date(now + t.dueInHours * 3_600_000),
      departmentId: deptId,
      assigneeId: STAGE_OWNER[stage] === "SALES" ? r.assigneeId : null,
      customerId: r.customerId, requestId: r.id, stage, createdById: actorId,
      autoKey: `stage:${r.id}:${stage}:${i}`,
      priority: r.priority,
    }).onConflictDoNothing();
  }
}

export async function stageContext(requestId: string) {
  const q = await db.execute<Record<string, string>>(sql`
    select
      (select count(*) from quotes where request_id = ${requestId} and status in ('APPROVED','SENT'))::int as approved_quotes,
      (select count(*) from quotes where request_id = ${requestId} and status = 'ACCEPTED')::int as accepted_quotes,
      (select count(*) from bookings where request_id = ${requestId} and status <> 'CANCELLED')::int as bookings,
      (select count(*) from bookings where request_id = ${requestId} and status in ('CONFIRMED','TICKETED'))::int as confirmed_bookings,
      (select count(*) from invoices where request_id = ${requestId} and status in ('ISSUED','PARTIALLY_PAID','PAID'))::int as issued_invoices,
      coalesce((select sum(total - amount_paid) from invoices where request_id = ${requestId} and status in ('ISSUED','PARTIALLY_PAID')),0)::text as balance,
      coalesce((select sum(amount_paid) from invoices where request_id = ${requestId} and status <> 'VOID'),0)::text as paid,
      (select count(*) from documents where request_id = ${requestId} and type in ('E_TICKET','HOTEL_VOUCHER','VISA','ITINERARY'))::int as docs,
      (select count(*) from quotes where request_id = ${requestId})::int as quotes`);
  const row = q.rows[0];
  return {
    approvedQuotes: Number(row.approved_quotes), acceptedQuotes: Number(row.accepted_quotes),
    bookings: Number(row.bookings), confirmedBookings: Number(row.confirmed_bookings),
    issuedInvoices: Number(row.issued_invoices), invoicesBalanceCents: toCents(row.balance),
    paidCents: toCents(row.paid), customerDocs: Number(row.docs), quotes: Number(row.quotes),
  };
}

export async function changeStage(actor: Actor, requestId: string, to: Stage, note?: string) {
  ensure(actor, "requests:stage");
  const r = await getRequestForActor(actor, requestId);
  if (r.status !== "OPEN") throw new AppError("REQUEST_NOT_OPEN");
  const ctx = await stageContext(requestId);
  const blockers = transitionBlockers(r.stage, to, ctx);
  if (to === "QUOTE_REVIEW" && STAGES.indexOf(to) > STAGES.indexOf(r.stage) && ctx.quotes === 0) blockers.push("NEEDS_QUOTE_DRAFT");
  if (blockers.length) throw new AppError("STAGE_BLOCKED", blockers);
  const owner = STAGE_OWNER[to];
  const deptId = await deptIdByCode(owner);
  const updated = await db.transaction(async (tx) => {
    const now = new Date();
    await tx.update(schema.stageHistory).set({ leftAt: now })
      .where(and(eq(schema.stageHistory.requestId, requestId), sql`${schema.stageHistory.leftAt} is null`));
    await tx.insert(schema.stageHistory).values({ requestId, stage: to, userId: actor.id, note: note ?? null, enteredAt: now });
    const [u] = await tx.update(schema.requests).set({
      stage: to, stageEnteredAt: now, departmentId: deptId, updatedAt: now,
    }).where(eq(schema.requests.id, requestId)).returning();
    await createStageTasks(tx, u, to, actor.id);
    await audit({ userId: actor.id, action: "STAGE_CHANGE", entityType: "request", entityId: requestId, customerId: r.customerId,
      summary: `${r.code}: ${r.stage} → ${to}${note ? ` (${note})` : ""}`, before: { stage: r.stage }, after: { stage: to } }, tx);
    return u;
  });
  await notifyOwnerOrManagers(null, deptId, {
    type: "STAGE_CHANGED", title: `الطلب ${r.code} انتقل إلى مرحلة جديدة`, body: r.title,
    entityType: "request", entityId: requestId, link: `/requests/${requestId}`, dedupeKey: `stage:${requestId}:${to}:${Date.now()}`,
  });
  return updated;
}

export async function closeRequest(actor: Actor, requestId: string, status: "WON" | "LOST" | "CANCELLED" | "CLOSED", reason?: string) {
  ensure(actor, "requests:stage");
  const r = await getRequestForActor(actor, requestId);
  const [u] = await db.update(schema.requests).set({ status, closedAt: new Date(), updatedAt: new Date() }).where(eq(schema.requests.id, requestId)).returning();
  await db.update(schema.stageHistory).set({ leftAt: new Date() })
    .where(and(eq(schema.stageHistory.requestId, requestId), sql`${schema.stageHistory.leftAt} is null`));
  await audit({ userId: actor.id, action: "CLOSE", entityType: "request", entityId: requestId, customerId: r.customerId, summary: `${r.code} → ${status}${reason ? `: ${reason}` : ""}`, before: { status: r.status }, after: { status } });
  return u;
}

export async function reopenRequest(actor: Actor, requestId: string) {
  ensure(actor, "requests:stage");
  const r = await getRequestForActor(actor, requestId);
  await db.update(schema.requests).set({ status: "OPEN", closedAt: null, updatedAt: new Date() }).where(eq(schema.requests.id, requestId));
  await db.insert(schema.stageHistory).values({ requestId, stage: r.stage, userId: actor.id, note: "REOPENED" });
  await audit({ userId: actor.id, action: "REOPEN", entityType: "request", entityId: requestId, customerId: r.customerId, summary: r.code });
}

/** Full 360° customer profile used by the CRM page. */
export async function customerProfile(actor: Actor, customerId: string) {
  ensure(actor, "customers:read");
  await assertCustomerVisible(actor, customerId);
  const customer = await db.query.customers.findFirst({ where: eq(schema.customers.id, customerId), with: { owner: true, travelers: true } });
  if (!customer) throw new AppError("NOT_FOUND");
  const scope = requestScope(actor);
  const [reqs, quotes, bookings, invoices, payments, docs, interactions, notes, tasks, auditTrail, inquiries] = await Promise.all([
    db.select().from(schema.requests).where(and(eq(schema.requests.customerId, customerId), scope)).orderBy(desc(schema.requests.createdAt)),
    db.select().from(schema.quotes).where(eq(schema.quotes.customerId, customerId)).orderBy(desc(schema.quotes.createdAt)),
    db.select().from(schema.bookings).where(eq(schema.bookings.customerId, customerId)).orderBy(desc(schema.bookings.serviceDate)),
    db.select().from(schema.invoices).where(eq(schema.invoices.customerId, customerId)).orderBy(desc(schema.invoices.createdAt)),
    db.select().from(schema.payments).where(eq(schema.payments.customerId, customerId)).orderBy(desc(schema.payments.receivedAt)),
    db.select().from(schema.documents).where(eq(schema.documents.customerId, customerId)).orderBy(desc(schema.documents.createdAt)),
    db.select({ i: schema.interactions, userName: schema.users.name }).from(schema.interactions)
      .leftJoin(schema.users, eq(schema.users.id, schema.interactions.userId))
      .where(eq(schema.interactions.customerId, customerId)).orderBy(desc(schema.interactions.occurredAt)),
    db.select({ n: schema.notes, userName: schema.users.name }).from(schema.notes)
      .leftJoin(schema.users, eq(schema.users.id, schema.notes.userId))
      .where(eq(schema.notes.customerId, customerId)).orderBy(desc(schema.notes.createdAt)),
    db.select().from(schema.tasks).where(eq(schema.tasks.customerId, customerId)).orderBy(desc(schema.tasks.createdAt)),
    db.select({ a: schema.auditLogs, userName: schema.users.name }).from(schema.auditLogs)
      .leftJoin(schema.users, eq(schema.users.id, schema.auditLogs.userId))
      .where(eq(schema.auditLogs.customerId, customerId)).orderBy(desc(schema.auditLogs.createdAt)).limit(200),
    db.select().from(schema.inquiries).where(eq(schema.inquiries.customerId, customerId)).orderBy(desc(schema.inquiries.createdAt)),
  ]);
  const billed = invoices.filter((i) => ["ISSUED", "PARTIALLY_PAID", "PAID"].includes(i.status));
  const totalCents = billed.reduce((s, i) => s + toCents(i.total), 0);
  const paidCents = billed.reduce((s, i) => s + toCents(i.amountPaid), 0);
  const receivedCents = payments.reduce((s, p) => s + toCents(p.amount), 0);
  return {
    customer, requests: reqs, quotes, bookings, invoices, payments, documents: docs, interactions, notes, tasks, auditTrail, inquiries,
    balance: { invoicedCents: totalCents, paidCents, dueCents: totalCents - paidCents, receivedCents, unallocatedCents: receivedCents - paidCents },
  };
}
