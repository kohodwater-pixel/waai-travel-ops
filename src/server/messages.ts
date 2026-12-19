import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { AppError, assertCustomerVisible, ensure, type Actor } from "./context";
import { notifyOwnerOrManagers } from "./notify";
import { sendEmail, sendWhatsApp } from "./integrations";
import { readDocumentFile } from "./operations";

export const PURPOSES = ["QUOTE", "BOOKING_CONFIRMATION", "TICKET", "VOUCHER", "INVOICE", "PAYMENT_REMINDER", "TRAVEL_REMINDER", "STATUS_UPDATE", "GENERAL"] as const;
/** Purposes that are financial or carry booking documents — always need a second person to approve. */
const SENSITIVE = new Set(["QUOTE", "INVOICE", "PAYMENT_REMINDER", "TICKET", "VOUCHER", "BOOKING_CONFIRMATION"]);

export const messageInput = z.object({
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  purpose: z.enum(PURPOSES),
  financial: z.boolean().default(false),
  customerId: z.string().uuid(),
  requestId: z.string().uuid().optional().nullable(),
  quoteId: z.string().uuid().optional().nullable(),
  invoiceId: z.string().uuid().optional().nullable(),
  toAddress: z.string().trim().min(3).max(300),
  subject: z.string().trim().max(300).optional().nullable(),
  body: z.string().trim().min(1).max(20000),
  attachmentIds: z.array(z.string().uuid()).default([]),
});

export async function createMessageDraft(actor: Actor, raw: z.input<typeof messageInput>) {
  ensure(actor, "messages:write");
  const d = messageInput.parse(raw);
  await assertCustomerVisible(actor, d.customerId);
  if (d.quoteId) {
    const q = await db.query.quotes.findFirst({ where: eq(schema.quotes.id, d.quoteId) });
    if (!q || !["APPROVED", "SENT", "ACCEPTED"].includes(q.status)) throw new AppError("QUOTE_NOT_APPROVED");
  }
  if (d.invoiceId) {
    const inv = await db.query.invoices.findFirst({ where: eq(schema.invoices.id, d.invoiceId) });
    if (!inv || ["DRAFT", "PENDING_APPROVAL", "VOID"].includes(inv.status)) throw new AppError("INVOICE_NOT_ISSUED");
  }
  const financial = d.financial || SENSITIVE.has(d.purpose) || !!d.quoteId || !!d.invoiceId || d.attachmentIds.length > 0;
  const [m] = await db.insert(schema.outboundMessages).values({ ...d, financial, createdById: actor.id, status: "DRAFT" }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "message", entityId: m.id, customerId: d.customerId, summary: `${d.channel} ${d.purpose}: ${d.subject ?? ""}` });
  return m;
}

export async function updateMessageDraft(actor: Actor, id: string, patch: { subject?: string | null; body?: string; toAddress?: string }) {
  ensure(actor, "messages:write");
  const m = await getMessage(actor, id);
  if (!["DRAFT", "REJECTED"].includes(m.status)) throw new AppError("MESSAGE_LOCKED");
  const [after] = await db.update(schema.outboundMessages).set({ ...patch, status: "DRAFT" }).where(eq(schema.outboundMessages.id, id)).returning();
  await audit({ userId: actor.id, action: "UPDATE", entityType: "message", entityId: id, customerId: m.customerId, before: m, after });
  return after;
}

export async function getMessage(actor: Actor, id: string) {
  const m = await db.query.outboundMessages.findFirst({ where: eq(schema.outboundMessages.id, id) });
  if (!m) throw new AppError("NOT_FOUND");
  if (m.customerId) await assertCustomerVisible(actor, m.customerId);
  return m;
}

export async function submitMessage(actor: Actor, id: string) {
  ensure(actor, "messages:write");
  const m = await getMessage(actor, id);
  if (!["DRAFT", "REJECTED"].includes(m.status)) throw new AppError("MESSAGE_NOT_DRAFT");
  await db.update(schema.outboundMessages).set({ status: "PENDING_APPROVAL" }).where(eq(schema.outboundMessages.id, id));
  const req = m.requestId ? await db.query.requests.findFirst({ where: eq(schema.requests.id, m.requestId) }) : null;
  await db.insert(schema.approvals).values({
    entityType: "MESSAGE", entityId: id, title: `إرسال ${m.channel === "EMAIL" ? "بريد" : "واتساب"}: ${m.subject ?? m.purpose}`,
    requiredRole: "DEPT_MANAGER", departmentId: req?.departmentId ?? actor.departmentId, requestedById: actor.id,
  });
  await audit({ userId: actor.id, action: "SUBMIT_APPROVAL", entityType: "message", entityId: id, customerId: m.customerId, summary: m.subject ?? m.purpose });
  await notifyOwnerOrManagers(null, req?.departmentId ?? actor.departmentId, {
    type: "APPROVAL_NEEDED", severity: "WARNING", title: `رسالة للعميل بانتظار الموافقة`, body: m.subject ?? m.purpose,
    entityType: "message", entityId: id, link: "/approvals", dedupeKey: `approve:msg:${id}`,
  });
}

/** Approve (and send) or reject a customer message. Nothing reaches a customer without passing here. */
export async function decideMessage(actor: Actor, id: string, approve: boolean, comment?: string) {
  ensure(actor, "messages:approve");
  const m = await getMessage(actor, id);
  if (m.status !== "PENDING_APPROVAL") throw new AppError("MESSAGE_NOT_PENDING");
  if (m.financial && m.createdById === actor.id && actor.role !== "SUPER_ADMIN") throw new AppError("CANNOT_APPROVE_OWN");
  await db.update(schema.approvals).set({ status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), comment: comment ?? null })
    .where(and(eq(schema.approvals.entityType, "MESSAGE"), eq(schema.approvals.entityId, id), eq(schema.approvals.status, "PENDING")));
  if (!approve) {
    await db.update(schema.outboundMessages).set({ status: "REJECTED", error: comment ?? null }).where(eq(schema.outboundMessages.id, id));
    await audit({ userId: actor.id, action: "REJECT", entityType: "message", entityId: id, customerId: m.customerId, summary: comment });
    return { sent: false, status: "REJECTED" as const };
  }
  await db.update(schema.outboundMessages).set({ status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }).where(eq(schema.outboundMessages.id, id));
  await audit({ userId: actor.id, action: "APPROVE", entityType: "message", entityId: id, customerId: m.customerId, summary: m.subject ?? m.purpose });
  return deliver(actor, id);
}

/** Tries to deliver an APPROVED message through the configured channel. */
export async function deliver(actor: Actor, id: string) {
  const m = await db.query.outboundMessages.findFirst({ where: eq(schema.outboundMessages.id, id) });
  if (!m || !["APPROVED", "FAILED"].includes(m.status) || !m.approvedById) throw new AppError("MESSAGE_NOT_APPROVED");
  try {
    if (m.channel === "EMAIL") {
      const docs = m.attachmentIds.length ? await db.select().from(schema.documents).where(inArray(schema.documents.id, m.attachmentIds)) : [];
      const attachments = await Promise.all(docs.map(async (d) => ({ filename: d.fileName, content: await readDocumentFile(d), contentType: d.mimeType ?? undefined })));
      await sendEmail({ to: m.toAddress, subject: m.subject ?? "Waai Travel", text: m.body, attachments });
    } else {
      await sendWhatsApp({ to: m.toAddress, text: m.body });
    }
    await db.update(schema.outboundMessages).set({ status: "SENT", sentAt: new Date(), error: null }).where(eq(schema.outboundMessages.id, id));
    if (m.quoteId) {
      const { markQuoteSent } = await import("./quotes");
      await markQuoteSent(m.quoteId);
    }
    if (m.customerId) {
      await db.insert(schema.interactions).values({
        customerId: m.customerId, requestId: m.requestId, type: m.channel === "EMAIL" ? "EMAIL" : "WHATSAPP", direction: "OUT",
        subject: m.subject, body: m.body, userId: actor.id,
      });
    }
    await audit({ userId: actor.id, action: "SEND", entityType: "message", entityId: id, customerId: m.customerId, summary: `${m.channel} → ${m.toAddress}` });
    return { sent: true, status: "SENT" as const };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await db.update(schema.outboundMessages).set({ status: "FAILED", error }).where(eq(schema.outboundMessages.id, id));
    await audit({ userId: actor.id, action: "SEND_FAILED", entityType: "message", entityId: id, customerId: m.customerId, summary: error });
    return { sent: false, status: "FAILED" as const, error };
  }
}

export async function listMessages(actor: Actor, status?: string) {
  ensure(actor, "messages:write");
  return db.select({ m: schema.outboundMessages, customerName: schema.customers.fullName }).from(schema.outboundMessages)
    .leftJoin(schema.customers, eq(schema.customers.id, schema.outboundMessages.customerId))
    .where(status ? eq(schema.outboundMessages.status, status as never) : undefined)
    .orderBy(desc(schema.outboundMessages.createdAt)).limit(200);
}
