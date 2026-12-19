import { and, eq, inArray, ilike } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { STAGES, type Stage } from "@/lib/workflow";
import { AppError, type Actor } from "./context";
import * as crm from "./crm";
import * as quotes from "./quotes";
import * as ops from "./operations";
import * as fin from "./finance";
import * as proc from "./procurement";

/**
 * Imports an existing (already running) trip in one go, through the same
 * domain functions the UI uses, so every guard, code and audit entry applies.
 * Super Admin only. Approvals made here are recorded as made by the importing admin.
 */
const SERVICE = z.enum(["FLIGHT", "HOTEL", "TRANSPORT", "VISA", "TOUR", "INSURANCE", "OTHER"]);

export const tripImportSchema = z.object({
  customer: z.object({
    fullName: z.string().min(2), type: z.enum(["INDIVIDUAL", "COMPANY", "GROUP"]).default("GROUP"),
    phone: z.string().optional(), email: z.string().optional(), nationality: z.string().optional(),
    notes: z.string().optional(), tags: z.array(z.string()).default([]),
  }),
  travelers: z.array(z.object({
    fullName: z.string().min(2), passportNumber: z.string().optional(), nationality: z.string().optional(),
    passportExpiry: z.string().optional(), birthDate: z.string().optional(), notes: z.string().optional(),
  })).default([]),
  suppliers: z.array(z.object({ key: z.string(), name: z.string().min(2), type: z.enum(["AIRLINE", "HOTEL", "TRANSPORT", "VISA_AGENT", "DMC", "OTHER"]), notes: z.string().optional() })).default([]),
  request: z.object({
    title: z.string().min(3), description: z.string().optional(), destination: z.string().optional(),
    departureDate: z.string().optional(), returnDate: z.string().optional(),
    adults: z.number().int().min(0), children: z.number().int().min(0).default(0),
    currency: z.string().length(3).default("SAR"), services: z.array(SERVICE).default([]),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"), source: z.string().optional(),
  }),
  quote: z.object({
    title: z.string().min(2), currency: z.string().length(3).default("SAR"), vatRate: z.number().min(0).max(100).default(15),
    terms: z.string().optional(), notesForCustomer: z.string().optional(),
    items: z.array(z.object({ type: SERVICE, description: z.string(), quantity: z.number().positive(), unitPrice: z.number().nonnegative(), unitCost: z.number().nonnegative().default(0) })).min(1),
    approvalComment: z.string().optional(), acceptanceNote: z.string().optional(),
  }),
  bookings: z.array(z.object({
    type: SERVICE, title: z.string().min(2), supplierKey: z.string().optional(), reference: z.string().optional(),
    serviceDate: z.string().optional(), serviceEndDate: z.string().optional(), pax: z.number().int().min(1),
    cost: z.number().nonnegative().default(0), sellPrice: z.number().nonnegative().default(0), currency: z.string().length(3).default("SAR"),
    details: z.string().optional(), status: z.enum(["PENDING", "ON_HOLD", "CONFIRMED", "TICKETED", "CANCELLED"]).default("PENDING"),
  })).default([]),
  invoice: z.object({ create: z.boolean().default(true), notes: z.string().optional() }).default({ create: true }),
  payments: z.array(z.object({
    payerName: z.string().min(2), amount: z.number().positive(), currency: z.string().length(3).default("SAR"),
    method: z.enum(["BANK_TRANSFER", "CASH", "CARD", "ONLINE", "OTHER"]).default("BANK_TRANSFER"),
    receivedAt: z.string().min(8), reference: z.string().optional(), bankAccount: z.string().optional(), notes: z.string().optional(),
    allocate: z.boolean().default(true),
  })).default([]),
  notes: z.array(z.string().min(1)).default([]),
  targetStage: z.enum(STAGES as unknown as [Stage, ...Stage[]]).default("CONFIRMED_DOCUMENTS"),
});
export type TripImport = z.infer<typeof tripImportSchema>;

export async function importTrip(actor: Actor, raw: unknown) {
  if (actor.role !== "SUPER_ADMIN") throw new AppError("FORBIDDEN");
  const d = tripImportSchema.parse(raw);

  // Refuse a second import of the same customer name to avoid duplicates.
  const dupe = await db.query.customers.findFirst({ where: ilike(schema.customers.fullName, d.customer.fullName) });
  if (dupe) throw new AppError("ALREADY_IMPORTED", { customerId: dupe.id });

  // suppliers (reuse by exact name)
  const supplierIds: Record<string, string> = {};
  for (const s of d.suppliers) {
    const found = await db.query.suppliers.findFirst({ where: eq(schema.suppliers.name, s.name) });
    supplierIds[s.key] = found ? found.id : (await proc.createSupplier(actor, { name: s.name, type: s.type, notes: s.notes ?? "" } as never)).id;
  }

  const customer = await crm.createCustomer(actor, {
    fullName: d.customer.fullName, type: d.customer.type, phone: d.customer.phone ?? "", email: d.customer.email ?? "",
    nationality: d.customer.nationality ?? "", tags: d.customer.tags, source: "استيراد رحلة قائمة",
  } as never);
  for (const t of d.travelers) await crm.addTraveler(actor, customer.id, t as never);

  const req = await crm.createRequest(actor, {
    customerId: customer.id, title: d.request.title, description: d.request.description ?? "", destination: d.request.destination ?? "",
    departureDate: d.request.departureDate ?? "", returnDate: d.request.returnDate ?? "", adults: d.request.adults, children: d.request.children,
    currency: d.request.currency, services: d.request.services, priority: d.request.priority, source: d.request.source ?? "",
  });
  const target = STAGES.indexOf(d.targetStage);
  const reach = (s: Stage) => STAGES.indexOf(s) <= target;

  // quote → review → approved → customer accepted
  const q = await quotes.createQuote(actor, req.id, {
    title: d.quote.title, currency: d.quote.currency, vatRate: d.quote.vatRate, discount: 0,
    terms: d.quote.terms ?? null, notesForCustomer: d.quote.notesForCustomer ?? null, items: d.quote.items,
  });
  if (reach("QUOTE_REVIEW")) await crm.changeStage(actor, req.id, "QUOTE_REVIEW", "استيراد رحلة قائمة");
  if (reach("CUSTOMER_ACCEPTED")) {
    await quotes.submitQuoteForApproval(actor, q.id);
    await quotes.decideQuote(actor, q.id, true, d.quote.approvalComment ?? "معتمد مسبقاً — رحلة قائمة");
    await crm.changeStage(actor, req.id, "CUSTOMER_ACCEPTED", "استيراد رحلة قائمة");
    await quotes.recordCustomerResponse(actor, q.id, true, d.quote.acceptanceNote ?? "العميل موافق مسبقاً");
  }
  if (reach("BOOKING_IN_PROGRESS")) await crm.changeStage(actor, req.id, "BOOKING_IN_PROGRESS", "استيراد رحلة قائمة");

  const bookingIds: string[] = [];
  for (const b of d.bookings) {
    const bk = await ops.createBooking(actor, req.id, {
      type: b.type, title: b.title, supplierId: b.supplierKey ? supplierIds[b.supplierKey] ?? "" : "", reference: b.reference ?? "",
      serviceDate: b.serviceDate ?? "", serviceEndDate: b.serviceEndDate ?? "", pax: b.pax, cost: b.cost, sellPrice: b.sellPrice,
      currency: b.currency, details: b.details ?? "",
    });
    if (b.status !== "PENDING") await ops.setBookingStatus(actor, bk.id, b.status, b.reference);
    bookingIds.push(bk.id);
  }

  let invoiceId: string | null = null;
  if (reach("PAYMENT_INVOICE")) {
    await crm.changeStage(actor, req.id, "PAYMENT_INVOICE", "استيراد رحلة قائمة");
    if (d.invoice.create) {
      const inv = await fin.draftInvoiceFromQuote(actor, req.id);
      invoiceId = inv!.id;
      if (d.invoice.notes) await db.update(schema.invoices).set({ notes: d.invoice.notes }).where(eq(schema.invoices.id, invoiceId));
      await fin.submitInvoice(actor, invoiceId);
      await fin.decideInvoice(actor, invoiceId, true, "معتمدة — رحلة قائمة");
    }
  }

  const paymentIds: string[] = [];
  for (const p of d.payments) {
    const pay = await fin.recordPayment(actor, {
      payerName: p.payerName, customerId: customer.id, amount: p.amount, currency: p.currency, method: p.method,
      receivedAt: p.receivedAt, reference: p.reference ?? "", bankAccount: p.bankAccount ?? "", notes: p.notes ?? null,
    });
    paymentIds.push(pay.id);
    if (p.allocate && invoiceId) await fin.allocatePayment(actor, pay.id, invoiceId, p.amount);
  }

  if (reach("CONFIRMED_DOCUMENTS") && invoiceId && paymentIds.length) await crm.changeStage(actor, req.id, "CONFIRMED_DOCUMENTS", "استيراد رحلة قائمة");

  // Tasks auto-created for stages the trip has already passed are done in reality.
  const current = (await db.query.requests.findFirst({ where: eq(schema.requests.id, req.id) }))!.stage as Stage;
  const passed = STAGES.slice(0, STAGES.indexOf(current));
  if (passed.length) {
    await db.update(schema.tasks).set({ status: "DONE", completedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.tasks.requestId, req.id), inArray(schema.tasks.stage, passed), inArray(schema.tasks.status, ["TODO", "IN_PROGRESS", "BLOCKED"])));
  }

  if (d.customer.notes) await crm.addNote(actor, { customerId: customer.id, body: d.customer.notes });
  for (const n of d.notes) await crm.addNote(actor, { requestId: req.id, customerId: customer.id, body: n });

  await audit({ userId: actor.id, action: "IMPORT", entityType: "request", entityId: req.id, customerId: customer.id,
    summary: `استيراد ${req.code}: ${d.travelers.length} مسافر، ${bookingIds.length} حجز، ${paymentIds.length} دفعة` });
  return { customerId: customer.id, requestId: req.id, quoteId: q.id, invoiceId, bookings: bookingIds.length, payments: paymentIds.length, stage: current };
}
