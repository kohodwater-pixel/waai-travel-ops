import { beforeAll, describe, expect, it } from "vitest";
import { eq, and } from "drizzle-orm";
import { db, schema } from "@/db";
import { resetDb, makeUser } from "./helpers";
import type { Actor } from "@/server/context";
import * as crm from "@/server/crm";
import * as quotes from "@/server/quotes";
import * as ops from "@/server/operations";
import * as fin from "@/server/finance";
import * as proc from "@/server/procurement";
import * as msg from "@/server/messages";
import * as admin from "@/server/admin";
import { stageContext } from "@/server/crm";

let salesA: Actor, salesB: Actor, salesMgr: Actor, opsUser: Actor, accountant: Actor, finMgr: Actor, superAdmin: Actor;

beforeAll(async () => {
  await resetDb();
  salesA = await makeUser("SALES", "SALES", "SalesA");
  salesB = await makeUser("SALES", "SALES", "SalesB");
  salesMgr = await makeUser("DEPT_MANAGER", "SALES", "SalesMgr");
  opsUser = await makeUser("OPERATIONS", "OPERATIONS", "Ops");
  accountant = await makeUser("ACCOUNTANT", "FINANCE", "Acc");
  finMgr = await makeUser("DEPT_MANAGER", "FINANCE", "FinMgr");
  superAdmin = await makeUser("SUPER_ADMIN", "MANAGEMENT", "Admin");
});

describe("structure", () => {
  it("has 7 departments with 3 assistants each", async () => {
    const depts = await admin.listDepartments();
    expect(depts).toHaveLength(7);
    for (const d of depts) {
      const full = await admin.departmentWithAssistants(d.code);
      expect(full.assistants).toHaveLength(3);
    }
  });
});

describe("full request lifecycle", () => {
  let customerId: string, requestId: string, quoteId: string, invoiceId: string;

  it("creates a customer and a request with analysis and stage-1 tasks", async () => {
    const c = await crm.createCustomer(salesA, { fullName: "خالد التجريبي", phone: "+966500000000", email: "k@example.com" });
    customerId = c.id;
    expect(c.code).toMatch(/^C-\d{4}-00001$/);
    const r = await crm.createRequest(salesA, {
      customerId, title: "عمرة لعائلة", description: "نبغى عمرة ٤ أشخاص فندق في مكة وطيران وتأشيرة ميزانية 20000 ريال",
      destination: "Makkah", departureDate: "2027-01-10", returnDate: "2027-01-17", adults: 4, services: ["FLIGHT", "HOTEL", "VISA"],
    });
    requestId = r.id;
    expect(r.stage).toBe("QUOTE_REQUESTED");
    const a = r.analysis as { services: string[]; completeness: number; paxHint: number | null };
    expect(a.services).toEqual(expect.arrayContaining(["FLIGHT", "HOTEL", "VISA"]));
    expect(a.paxHint).toBe(4);
    const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.requestId, requestId));
    expect(tasks.length).toBe(3);
    const hist = await db.select().from(schema.stageHistory).where(eq(schema.stageHistory.requestId, requestId));
    expect(hist).toHaveLength(1);
  });

  it("scopes requests: another salesperson cannot see it", async () => {
    // same department → visible; make B from another dept to prove scoping
    const outsider = await makeUser("SALES", "MARKETING", "Outsider");
    await expect(crm.getRequestForActor(outsider, requestId)).rejects.toThrow("NOT_FOUND");
    await expect(crm.customerProfile(outsider, customerId)).rejects.toThrow(/FORBIDDEN/);
    expect((await crm.getRequestForActor(salesMgr, requestId)).id).toBe(requestId);
  });

  it("blocks stage skipping and requires a quote draft for review", async () => {
    await expect(crm.changeStage(salesA, requestId, "CUSTOMER_ACCEPTED")).rejects.toThrow("STAGE_BLOCKED");
    await expect(crm.changeStage(salesA, requestId, "QUOTE_REVIEW")).rejects.toMatchObject({ details: ["NEEDS_QUOTE_DRAFT"] });
  });

  it("procurement collects offers, sales drafts a quote from them with a margin", async () => {
    const proc1 = await makeUser("DEPT_MANAGER", "PROCUREMENT", "ProcMgr");
    const airline = await proc.createSupplier(proc1, { name: "Saudia", type: "AIRLINE" });
    const hotel = await proc.createSupplier(proc1, { name: "Hilton Makkah", type: "HOTEL" });
    const gaps = await proc.offerGaps(proc1, requestId, true);
    expect(gaps.missing.sort()).toEqual(["FLIGHT", "HOTEL", "VISA"]);
    const o1 = await proc.addOffer(proc1, { supplierId: airline.id, requestId, type: "FLIGHT", title: "SV RUH-JED x4", price: 4000, validUntil: new Date(Date.now() + 5 * 86400000).toISOString() });
    const o2 = await proc.addOffer(proc1, { supplierId: hotel.id, requestId, type: "HOTEL", title: "Hilton 7 nights", price: 6000, serviceDate: "2027-01-10" });
    const o3 = await proc.addOffer(proc1, { supplierId: hotel.id, requestId, type: "HOTEL", title: "Cheaper hotel", price: 5000, serviceDate: "2027-01-10" });
    const cmp = await proc.compareOffers(proc1, requestId);
    const hotels = cmp.find((g) => g.type === "HOTEL")!;
    expect(hotels.best).toBe(o3.id);
    const q = await quotes.draftQuoteFromOffers(salesA, requestId, [o1.id, o2.id], 10);
    quoteId = q.id;
    expect(q.subtotal).toBe("11000.00");
    expect(q.costTotal).toBe("10000.00");
    expect(q.vatAmount).toBe("1650.00");
    expect(q.total).toBe("12650.00");
  });

  it("enforces quote approval by someone else, then moves stages", async () => {
    await crm.changeStage(salesA, requestId, "QUOTE_REVIEW");
    await quotes.submitQuoteForApproval(salesA, quoteId);
    await expect(quotes.decideQuote(salesA, quoteId, true)).rejects.toThrow(/FORBIDDEN/); // sales has no approve permission
    await quotes.decideQuote(salesMgr, quoteId, true, "ok");
    const q = await quotes.getQuote(salesA, quoteId);
    expect(q.status).toBe("APPROVED");
    const ap = await db.select().from(schema.approvals).where(eq(schema.approvals.entityId, quoteId));
    expect(ap[0].status).toBe("APPROVED");
    await crm.changeStage(salesA, requestId, "CUSTOMER_ACCEPTED");
  });

  it("a quote email needs approval; without a tested email integration it fails honestly", async () => {
    const m = await msg.createMessageDraft(salesA, { channel: "EMAIL", purpose: "QUOTE", customerId, requestId, quoteId, toAddress: "k@example.com", subject: "عرض السعر", body: "مرفق عرض السعر" });
    expect(m.financial).toBe(true);
    await msg.submitMessage(salesA, m.id);
    const res = await msg.decideMessage(salesMgr, m.id, true);
    expect(res.sent).toBe(false);
    expect(res.status).toBe("FAILED");
    const after = await msg.getMessage(salesMgr, m.id);
    expect(after.error).toMatch(/EMAIL_NOT_ENABLED/);
    const q = await quotes.getQuote(salesA, quoteId);
    expect(q.status).toBe("APPROVED"); // not marked as sent
  });

  it("customer accepts → trip file → invoice → payment → documents → close", async () => {
    await expect(crm.changeStage(salesA, requestId, "BOOKING_IN_PROGRESS")).rejects.toMatchObject({ details: ["NEEDS_ACCEPTED_QUOTE"] });
    await quotes.recordCustomerResponse(salesA, quoteId, true);
    await crm.changeStage(salesA, requestId, "BOOKING_IN_PROGRESS");

    const bookings = await ops.createTripFileFromQuote(opsUser, requestId);
    expect(bookings).toHaveLength(2);
    await expect(ops.createTripFileFromQuote(opsUser, requestId)).rejects.toThrow("TRIP_FILE_EXISTS");
    await expect(ops.setBookingStatus(opsUser, bookings[0].id, "CONFIRMED")).rejects.toThrow("REFERENCE_REQUIRED");
    await ops.setBookingStatus(opsUser, bookings[0].id, "TICKETED", "ABC123");
    await ops.setBookingStatus(opsUser, bookings[1].id, "CONFIRMED", "HTL-9");

    await crm.changeStage(opsUser, requestId, "PAYMENT_INVOICE");
    const inv = await fin.draftInvoiceFromQuote(accountant, requestId);
    invoiceId = inv!.id;
    expect(inv!.total).toBe("12650.00");
    await fin.submitInvoice(accountant, invoiceId);
    await expect(fin.decideInvoice(accountant, invoiceId, true)).rejects.toThrow(/FORBIDDEN/);
    await fin.decideInvoice(finMgr, invoiceId, true);

    await expect(crm.changeStage(accountant, requestId, "CONFIRMED_DOCUMENTS")).rejects.toThrow(/FORBIDDEN/); // accountant can't move stages
    await expect(crm.changeStage(opsUser, requestId, "CONFIRMED_DOCUMENTS")).rejects.toMatchObject({ details: ["NEEDS_PAYMENT"] });

    const p = await fin.recordPayment(accountant, { payerName: "MR خالد التجريبي", amount: 10000, receivedAt: "2026-12-01", reference: "TRX-1" });
    await expect(fin.recordPayment(accountant, { payerName: "dup", amount: 10000, receivedAt: "2026-12-01", reference: "TRX-1" })).rejects.toThrow("DUPLICATE_PAYMENT");
    const sugg = await fin.suggestMatches(accountant);
    expect(sugg.find((s) => s.paymentId === p.id)?.candidates[0]?.invoiceId).toBe(invoiceId);
    await expect(fin.allocatePayment(accountant, p.id, invoiceId, 10000.01)).rejects.toThrow("EXCEEDS_PAYMENT_BALANCE");
    const r1 = await fin.allocatePayment(accountant, p.id, invoiceId, 10000);
    expect(r1.invoiceStatus).toBe("PARTIALLY_PAID");
    expect(r1.remainingCents).toBe(265000);
    const rec = await fin.receivables(accountant);
    expect(rec[0].due).toBe("2650.00");

    await crm.changeStage(opsUser, requestId, "CONFIRMED_DOCUMENTS");
    await expect(crm.changeStage(opsUser, requestId, "CLOSED_FOLLOWUP")).rejects.toMatchObject({ details: expect.arrayContaining(["NEEDS_DOCUMENTS", "NEEDS_FULL_PAYMENT"]) });

    await ops.storeDocument(opsUser, { file: { name: "ticket.pdf", type: "application/pdf", bytes: Buffer.from("%PDF-1.4 test") }, requestId, bookingId: bookings[0].id, type: "E_TICKET" });
    await expect(ops.storeDocument(opsUser, { file: { name: "x.exe", type: "application/x-msdownload", bytes: Buffer.from("MZ") }, requestId, type: "OTHER" })).rejects.toThrow("FILE_TYPE_NOT_ALLOWED");
    const p2 = await fin.recordPayment(accountant, { payerName: "خالد", amount: 2650, receivedAt: "2026-12-02", customerId });
    const r2 = await fin.allocatePayment(accountant, p2.id, invoiceId, 2650);
    expect(r2.invoiceStatus).toBe("PAID");

    const ctx = await stageContext(requestId);
    expect(ctx.invoicesBalanceCents).toBe(0);
    await crm.changeStage(opsUser, requestId, "CLOSED_FOLLOWUP");

    const hist = await db.select().from(schema.stageHistory).where(eq(schema.stageHistory.requestId, requestId));
    expect(hist).toHaveLength(7);
    expect(hist.filter((h) => !h.leftAt)).toHaveLength(1);
  });

  it("the customer profile aggregates everything, with balances and audit trail", async () => {
    const prof = await crm.customerProfile(salesMgr, customerId);
    expect(prof.requests).toHaveLength(1);
    expect(prof.quotes).toHaveLength(1);
    expect(prof.bookings).toHaveLength(2);
    expect(prof.invoices).toHaveLength(1);
    expect(prof.payments).toHaveLength(2);
    expect(prof.documents).toHaveLength(1);
    expect(prof.balance.dueCents).toBe(0);
    expect(prof.auditTrail.length).toBeGreaterThan(10);
    expect(prof.auditTrail.some((a) => a.a.action === "STAGE_CHANGE")).toBe(true);
  });

  it("customer portal shows only published documents and needs an enabled token", async () => {
    const token = await crm.setPortalAccess(salesA, customerId, true);
    const data = await admin.portalData(token!);
    expect(data?.customer.name).toBe("خالد التجريبي");
    expect(data?.documents).toHaveLength(0);
    const doc = (await db.select().from(schema.documents).where(eq(schema.documents.customerId, customerId)))[0];
    await expect(ops.publishDocument(opsUser, doc.id, true)).rejects.toThrow(/FORBIDDEN/);
    await ops.publishDocument(salesMgr, doc.id, true);
    expect((await admin.portalData(token!))?.documents).toHaveLength(1);
    expect(await admin.portalDocument(token!, doc.id)).not.toBeNull();
    await crm.setPortalAccess(salesA, customerId, false);
    expect(await admin.portalData(token!)).toBeNull();
    expect(await admin.portalData("short")).toBeNull();
  });
});

describe("payments", () => {
  it("prevents over-allocation of an invoice", async () => {
    const c = await crm.createCustomer(salesB, { fullName: "Fatima El Karmous" });
    const inv = await fin.createInvoice(accountant, { customerId: c.id, vatRate: 0, items: [{ description: "Package", quantity: 1, unitPrice: 1000 }] });
    await fin.submitInvoice(accountant, inv.id);
    await fin.decideInvoice(finMgr, inv.id, true);
    const p = await fin.recordPayment(accountant, { payerName: "EL KARMOUS FATIMA", amount: 1500, receivedAt: "2026-12-03" });
    const s = await fin.suggestMatches(accountant);
    expect(s.find((x) => x.paymentId === p.id)?.candidates[0]?.invoiceId).toBe(inv.id);
    await expect(fin.allocatePayment(accountant, p.id, inv.id, 1200)).rejects.toThrow("EXCEEDS_INVOICE_DUE");
    await fin.allocatePayment(accountant, p.id, inv.id, 1000);
    const bal = await fin.paymentBalance(p.id);
    expect(bal.unallocatedCents).toBe(50000);
    const updated = await db.query.invoices.findFirst({ where: and(eq(schema.invoices.id, inv.id)) });
    expect(updated?.status).toBe("PAID");
  });
});
