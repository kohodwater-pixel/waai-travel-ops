import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { toCents } from "@/lib/money";
import { AppError, deptIdByCode, ensure, type Actor } from "./context";
import { getRequestForActor } from "./crm";

export const supplierInput = z.object({
  name: z.string().trim().min(2).max(200),
  type: z.enum(["AIRLINE", "HOTEL", "TRANSPORT", "VISA_AGENT", "DMC", "OTHER"]),
  contactName: z.string().trim().max(200).optional().nullable().transform((v) => v || null),
  email: z.string().trim().email().optional().or(z.literal("")).transform((v) => v || null),
  phone: z.string().trim().max(32).optional().nullable().transform((v) => v || null),
  city: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
  notes: z.string().max(5000).optional().nullable(),
});

export async function createSupplier(actor: Actor, raw: z.input<typeof supplierInput>) {
  ensure(actor, "procurement:write");
  const d = supplierInput.parse(raw);
  const [s] = await db.insert(schema.suppliers).values({ ...d, notes: d.notes ?? null }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "supplier", entityId: s.id, summary: s.name, after: s });
  return s;
}

export async function updateSupplier(actor: Actor, id: string, raw: z.input<typeof supplierInput> & { active?: boolean }) {
  ensure(actor, "procurement:write");
  const before = await db.query.suppliers.findFirst({ where: eq(schema.suppliers.id, id) });
  if (!before) throw new AppError("NOT_FOUND");
  const d = supplierInput.parse(raw);
  const [after] = await db.update(schema.suppliers).set({ ...d, notes: d.notes ?? null, active: raw.active ?? before.active }).where(eq(schema.suppliers.id, id)).returning();
  await audit({ userId: actor.id, action: "UPDATE", entityType: "supplier", entityId: id, before, after });
  return after;
}

export async function listSuppliers(actor: Actor) {
  ensure(actor, "procurement:read");
  return db.select().from(schema.suppliers).orderBy(asc(schema.suppliers.name));
}

export const offerInput = z.object({
  supplierId: z.string().uuid(),
  requestId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  type: z.enum(["FLIGHT", "HOTEL", "TRANSPORT", "VISA", "TOUR", "INSURANCE", "OTHER"]),
  title: z.string().trim().min(2).max(300),
  details: z.string().max(5000).optional().nullable(),
  serviceDate: z.string().optional().nullable().transform((v) => v || null),
  serviceEndDate: z.string().optional().nullable().transform((v) => v || null),
  price: z.coerce.number().nonnegative(),
  currency: z.string().length(3).default("SAR"),
  validUntil: z.string().optional().nullable().transform((v) => (v ? new Date(v) : null)),
});

export async function addOffer(actor: Actor, raw: z.input<typeof offerInput>) {
  ensure(actor, "procurement:write");
  const d = offerInput.parse(raw);
  if (d.requestId) await getRequestForActor(actor, d.requestId);
  const [o] = await db.insert(schema.supplierOffers).values({ ...d, price: String(d.price), details: d.details ?? null, receivedById: actor.id }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "supplier_offer", entityId: o.id, summary: `${o.title} ${o.price} ${o.currency}` });
  return o;
}

export async function setOfferStatus(actor: Actor, id: string, status: "ACTIVE" | "SELECTED" | "EXPIRED" | "REJECTED") {
  ensure(actor, "procurement:write");
  await db.update(schema.supplierOffers).set({ status }).where(eq(schema.supplierOffers.id, id));
  await audit({ userId: actor.id, action: "STATUS_CHANGE", entityType: "supplier_offer", entityId: id, summary: status });
}

export async function listOffers(actor: Actor, opts: { requestId?: string; status?: string } = {}) {
  ensure(actor, "procurement:read");
  const conds = [];
  if (opts.requestId) conds.push(eq(schema.supplierOffers.requestId, opts.requestId));
  if (opts.status) conds.push(eq(schema.supplierOffers.status, opts.status as never));
  return db.select({ o: schema.supplierOffers, supplierName: schema.suppliers.name, requestCode: schema.requests.code })
    .from(schema.supplierOffers)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
    .leftJoin(schema.requests, eq(schema.requests.id, schema.supplierOffers.requestId))
    .where(and(...conds)).orderBy(desc(schema.supplierOffers.createdAt)).limit(500);
}

/** Procurement assistant #1: which services of a request still have no supplier offer; creates collection tasks. */
export async function offerGaps(actor: Actor, requestId: string, createTasks = false) {
  ensure(actor, "procurement:read");
  const req = await getRequestForActor(actor, requestId);
  const offers = await db.select({ type: schema.supplierOffers.type }).from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.requestId, requestId), sql`${schema.supplierOffers.status} in ('ACTIVE','SELECTED')`));
  const have = new Set(offers.map((o) => o.type));
  const missing = req.services.filter((s) => !have.has(s as never));
  if (createTasks && missing.length) {
    ensure(actor, "tasks:write");
    const dept = await deptIdByCode("PROCUREMENT");
    for (const m of missing) {
      await db.insert(schema.tasks).values({
        title: `جمع عروض أسعار (${m}) — ${req.code}`, departmentId: dept, requestId, customerId: req.customerId,
        dueAt: new Date(Date.now() + 24 * 3_600_000), createdById: actor.id, autoKey: `offers:${requestId}:${m}`, priority: req.priority,
      }).onConflictDoNothing();
    }
  }
  return { services: req.services, missing };
}

/** Procurement assistant #2: compares active offers of the same type — cheapest, validity, date fit. */
export async function compareOffers(actor: Actor, requestId: string) {
  ensure(actor, "procurement:read");
  const req = await getRequestForActor(actor, requestId);
  const rows = await listOffers(actor, { requestId });
  const groups = new Map<string, typeof rows>();
  for (const r of rows.filter((x) => x.o.status !== "REJECTED")) {
    groups.set(r.o.type, [...(groups.get(r.o.type) ?? []), r]);
  }
  const now = Date.now();
  return [...groups.entries()].map(([type, list]) => {
    const scored = list.map((r) => {
      const expired = !!r.o.validUntil && r.o.validUntil.getTime() < now;
      const hoursLeft = r.o.validUntil ? Math.round((r.o.validUntil.getTime() - now) / 3_600_000) : null;
      const dateFit = !req.departureDate || !r.o.serviceDate ? null : r.o.serviceDate === req.departureDate || (r.o.serviceDate >= req.departureDate && (!req.returnDate || r.o.serviceDate <= req.returnDate));
      return { offer: r.o, supplierName: r.supplierName, priceCents: toCents(r.o.price), expired, hoursLeft, dateFit };
    }).sort((a, b) => Number(a.expired) - Number(b.expired) || a.priceCents - b.priceCents);
    const valid = scored.filter((s) => !s.expired);
    const best = valid[0] ?? null;
    const cheapest = valid.length ? Math.min(...valid.map((v) => v.priceCents)) : null;
    return { type, best: best?.offer.id ?? null, items: scored.map((s) => ({ ...s, diffFromCheapestCents: cheapest == null ? null : s.priceCents - cheapest })) };
  });
}

/** Procurement assistant #3: marks expired offers and returns those expiring within `hours`. */
export async function sweepOfferExpiry(hours = 48) {
  await db.update(schema.supplierOffers).set({ status: "EXPIRED" })
    .where(and(eq(schema.supplierOffers.status, "ACTIVE"), sql`${schema.supplierOffers.validUntil} < now()`));
  return db.select({ o: schema.supplierOffers, supplierName: schema.suppliers.name }).from(schema.supplierOffers)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
    .where(and(eq(schema.supplierOffers.status, "ACTIVE"), sql`${schema.supplierOffers.validUntil} between now() and now() + (${hours} || ' hours')::interval`));
}
