import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { toCents, fromCents } from "@/lib/money";
import { AppError, type Actor } from "./context";
import * as quotes from "./quotes";
import * as fin from "./finance";

/**
 * Revises the selling price of an already-accepted quote (e.g. agreed discount after acceptance).
 * Creates a new quote version with the new prices, approves and accepts it, voids the old invoice,
 * issues a new one and moves the same payments onto it. Super Admin only; every step is audited.
 */
export const reviseInput = z.object({
  reason: z.string().trim().min(3).max(500),
  items: z.array(z.object({ unitPrice: z.coerce.number().nonnegative(), unitCost: z.coerce.number().nonnegative(), description: z.string().trim().max(500).optional() })).min(1),
  terms: z.string().max(5000).optional(),
  invoiceNotes: z.string().max(5000).optional(),
});

export async function reviseAcceptedQuote(actor: Actor, quoteId: string, raw: z.input<typeof reviseInput>) {
  if (actor.role !== "SUPER_ADMIN") throw new AppError("FORBIDDEN");
  const d = reviseInput.parse(raw);
  const old = await quotes.quoteWithItems(actor, quoteId);
  if (old.status !== "ACCEPTED") throw new AppError("QUOTE_NOT_ACCEPTED");
  if (d.items.length !== old.items.length) throw new AppError("VALIDATION");

  // 1. new version with the revised prices
  const v2 = await quotes.createQuote(actor, old.requestId, {
    title: old.title, currency: old.currency, discount: Number(old.discount), vatRate: Number(old.vatRate),
    validUntil: null, terms: d.terms ?? old.terms, notesForCustomer: old.notesForCustomer,
    items: old.items.map((i, k) => ({ type: i.type, description: d.items[k].description || i.description, quantity: Number(i.quantity), unitPrice: d.items[k].unitPrice, unitCost: d.items[k].unitCost })),
  });
  await quotes.submitQuoteForApproval(actor, v2.id);
  await quotes.decideQuote(actor, v2.id, true, `تعديل السعر: ${d.reason}`);

  // 2. move payments off the old invoice and void it
  const oldInv = await db.query.invoices.findFirst({ where: and(eq(schema.invoices.quoteId, quoteId), sql`${schema.invoices.status} <> 'VOID'`) });
  const moved: { paymentId: string; amount: string }[] = [];
  if (oldInv) {
    const allocs = await db.select().from(schema.paymentAllocations).where(eq(schema.paymentAllocations.invoiceId, oldInv.id)).orderBy(asc(schema.paymentAllocations.createdAt));
    for (const a of allocs) { moved.push({ paymentId: a.paymentId, amount: a.amount }); await fin.unallocate(actor, a.id); }
    await fin.voidInvoice(actor, oldInv.id, `استُبدلت بفاتورة العرض ${v2.code} — ${d.reason}`);
  }

  // 3. the old accepted version is superseded; the new one is the accepted price
  await db.update(schema.quotes).set({ status: "EXPIRED", updatedAt: new Date() }).where(eq(schema.quotes.id, quoteId));
  await quotes.recordCustomerResponse(actor, v2.id, true, d.reason);

  // 4. new invoice with the same payments
  let newInvoiceId: string | null = null;
  if (oldInv) {
    const inv = await fin.draftInvoiceFromQuote(actor, old.requestId);
    newInvoiceId = inv!.id;
    const notes = d.invoiceNotes ?? oldInv.notes;
    if (notes) await db.update(schema.invoices).set({ notes }).where(eq(schema.invoices.id, newInvoiceId));
    await fin.submitInvoice(actor, newInvoiceId);
    await fin.decideInvoice(actor, newInvoiceId, true, `تعديل السعر: ${d.reason}`);
    let due = toCents(inv!.total);
    for (const m of moved) {
      const amt = Math.min(toCents(m.amount), due);
      if (amt <= 0) break;
      await fin.allocatePayment(actor, m.paymentId, newInvoiceId, Number(fromCents(amt)));
      due -= amt;
    }
  }
  await audit({ userId: actor.id, action: "REVISE_PRICE", entityType: "quote", entityId: v2.id, customerId: old.customerId,
    summary: `${old.code} ${old.total} → ${v2.code} ${v2.total} ${old.currency}: ${d.reason}` });
  return { quoteId: v2.id, invoiceId: newInvoiceId };
}
