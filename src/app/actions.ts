"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { ZodError } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { createSession, destroySession, getSessionUser, verifyCredentials, clientIp, type SessionUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { AppError } from "@/server/context";
import { ForbiddenError } from "@/lib/rbac";
import * as crm from "@/server/crm";
import * as quotes from "@/server/quotes";
import * as ops from "@/server/operations";
import * as importer from "@/server/importer";
import * as revise from "@/server/revise";
import * as fin from "@/server/finance";
import * as tasks from "@/server/tasks";
import * as proc from "@/server/procurement";
import * as svc from "@/server/service";
import * as mkt from "@/server/marketing";
import * as msg from "@/server/messages";
import * as integ from "@/server/integrations";
import * as admin from "@/server/admin";
import type { Stage } from "@/lib/workflow";

/* ───────────── plumbing ───────────── */

function str(fd: FormData, k: string) {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
}
/** Picks form fields; empty strings become undefined so schema defaults apply. */
function obj(fd: FormData, keys: string[]) {
  const o: Record<string, string | undefined> = {};
  for (const k of keys) { const v = str(fd, k).trim(); o[k] = v === "" ? undefined : v; }
  return o;
}
function withParam(path: string, k: string, v: string) {
  const [p, q = ""] = path.split("?");
  const sp = new URLSearchParams(q);
  sp.delete("ok"); sp.delete("error");
  sp.set(k, v);
  return `${p}?${sp.toString()}`;
}
function errCode(e: unknown) {
  if (e instanceof ForbiddenError) return "FORBIDDEN";
  if (e instanceof AppError) return Array.isArray(e.details) ? `${e.code}:${(e.details as string[]).join(",")}` : e.code;
  if (e instanceof ZodError) return `VALIDATION:${e.issues.map((i) => i.path.join(".")).join(",")}`;
  if (e instanceof Error && e.message.startsWith("FORBIDDEN")) return "FORBIDDEN";
  console.error(e);
  return "UNEXPECTED";
}
async function backOf(fd: FormData) {
  const b = str(fd, "back");
  if (b.startsWith("/")) return b;
  const ref = (await headers()).get("referer");
  try { return ref ? new URL(ref).pathname + new URL(ref).search : "/"; } catch { return "/"; }
}

/** Runs a mutation as the signed-in employee, then redirects back with ?ok or ?error. */
async function run(fd: FormData, fn: (u: SessionUser) => Promise<string | void>) {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  const back = await backOf(fd);
  let next: string | void;
  try {
    next = await fn(u);
  } catch (e) {
    redirect(withParam(back, "error", errCode(e)));
  }
  revalidatePath("/", "layout");
  redirect(next ? next : withParam(back, "ok", "1"));
}

/* ───────────── auth & preferences ───────────── */

export async function loginAction(fd: FormData) {
  const user = await verifyCredentials(str(fd, "email"), str(fd, "password"));
  if (!user) {
    await audit({ actorLabel: str(fd, "email").slice(0, 120), action: "LOGIN_FAILED", entityType: "user", ip: await clientIp() });
    redirect("/login?error=INVALID_LOGIN");
  }
  await createSession(user.id);
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
  await audit({ userId: user.id, action: "LOGIN", entityType: "user", entityId: user.id, ip: await clientIp() });
  redirect("/");
}

export async function logoutAction() {
  const u = await getSessionUser();
  if (u) await audit({ userId: u.id, action: "LOGOUT", entityType: "user", entityId: u.id });
  await destroySession();
  redirect("/login");
}

export async function setLocaleAction(fd: FormData) {
  const l = str(fd, "locale") === "en" ? "en" : "ar";
  (await cookies()).set("locale", l, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const u = await getSessionUser();
  if (u) await db.update(schema.users).set({ locale: l }).where(eq(schema.users.id, u.id));
  redirect(await backOf(fd));
}

/* ───────────── customers ───────────── */

const CUSTOMER_KEYS = ["fullName", "type", "email", "phone", "whatsapp", "nationality", "city", "passportNumber", "passportExpiry", "source"];

export async function createCustomerAction(fd: FormData) {
  return run(fd, async (u) => {
    const c = await crm.createCustomer(u, { ...obj(fd, CUSTOMER_KEYS), tags: str(fd, "tags").split(",").map((t) => t.trim()).filter(Boolean) } as never);
    return `/customers/${c.id}?ok=1`;
  });
}
export async function updateCustomerAction(fd: FormData) {
  return run(fd, async (u) => {
    await crm.updateCustomer(u, str(fd, "id"), { ...obj(fd, CUSTOMER_KEYS), tags: str(fd, "tags").split(",").map((t) => t.trim()).filter(Boolean), ownerId: str(fd, "ownerId") || null } as never);
  });
}
export async function addTravelerAction(fd: FormData) {
  return run(fd, async (u) => { await crm.addTraveler(u, str(fd, "customerId"), obj(fd, ["fullName", "passportNumber", "passportExpiry", "nationality", "birthDate"]) as never); });
}
export async function removeTravelerAction(fd: FormData) {
  return run(fd, async (u) => { await crm.removeTraveler(u, str(fd, "id")); });
}
export async function logInteractionAction(fd: FormData) {
  return run(fd, async (u) => { await crm.logInteraction(u, str(fd, "customerId"), { ...obj(fd, ["type", "direction", "subject", "body"]), requestId: str(fd, "requestId") || null } as never); });
}
export async function addNoteAction(fd: FormData) {
  return run(fd, async (u) => { await crm.addNote(u, { customerId: str(fd, "customerId") || null, requestId: str(fd, "requestId") || null, body: str(fd, "body") }); });
}
export async function portalAction(fd: FormData) {
  return run(fd, async (u) => {
    const op = str(fd, "op");
    if (op === "rotate") await crm.rotatePortalToken(u, str(fd, "customerId"));
    else await crm.setPortalAccess(u, str(fd, "customerId"), op === "enable");
  });
}

/* ───────────── requests ───────────── */

const REQ_KEYS = ["customerId", "title", "description", "destination", "departureDate", "returnDate", "adults", "children", "infants", "budget", "currency", "priority", "assigneeId", "source"];

export async function createRequestAction(fd: FormData) {
  return run(fd, async (u) => {
    const d = obj(fd, REQ_KEYS);
    const r = await crm.createRequest(u, { ...d, assigneeId: d.assigneeId || null, services: fd.getAll("services") as never } as never);
    return `/requests/${r.id}?ok=1`;
  });
}
export async function updateRequestAction(fd: FormData) {
  return run(fd, async (u) => {
    const d = obj(fd, REQ_KEYS.filter((k) => k !== "customerId"));
    await crm.updateRequest(u, str(fd, "id"), { ...d, assigneeId: d.assigneeId || null, services: fd.getAll("services") as never } as never);
  });
}
export async function changeStageAction(fd: FormData) {
  return run(fd, async (u) => { await crm.changeStage(u, str(fd, "id"), str(fd, "to") as Stage, str(fd, "note") || undefined); });
}
export async function closeRequestAction(fd: FormData) {
  return run(fd, async (u) => {
    if (str(fd, "op") === "reopen") await crm.reopenRequest(u, str(fd, "id"));
    else await crm.closeRequest(u, str(fd, "id"), str(fd, "status") as never, str(fd, "reason") || undefined);
  });
}
export async function clarifyDraftAction(fd: FormData) {
  return run(fd, async (u) => {
    const r = await crm.getRequestForActor(u, str(fd, "id"));
    const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, r.customerId) });
    const { clarifyingQuestions } = await import("@/server/assistants/sales");
    const body = clarifyingQuestions(r.analysis as never, c?.fullName ?? "");
    if (!body) throw new AppError("NOTHING_MISSING");
    const m = await msg.createMessageDraft(u, { channel: c?.email ? "EMAIL" : "WHATSAPP", purpose: "GENERAL", customerId: r.customerId, requestId: r.id, toAddress: c?.email ?? c?.whatsapp ?? c?.phone ?? "-", subject: `استكمال بيانات طلبك ${r.code}`, body });
    return `/messages/${m.id}?ok=1`;
  });
}

/* ───────────── quotes ───────────── */

function quotePayload(fd: FormData) {
  const types = fd.getAll("itemType").map(String), descs = fd.getAll("itemDescription").map(String), qtys = fd.getAll("itemQuantity").map(String),
    prices = fd.getAll("itemUnitPrice").map(String), costs = fd.getAll("itemUnitCost").map(String), offers = fd.getAll("itemOfferId").map(String);
  const items = descs.map((d, i) => ({ type: types[i] || "OTHER", description: d, quantity: qtys[i] || "1", unitPrice: prices[i] || "0", unitCost: costs[i] || "0", supplierOfferId: offers[i] || null }))
    .filter((i) => i.description.trim());
  return { ...obj(fd, ["title", "currency", "discount", "vatRate", "validUntil", "terms", "notesForCustomer"]), items } as never;
}
export async function createQuoteAction(fd: FormData) {
  return run(fd, async (u) => { const q = await quotes.createQuote(u, str(fd, "requestId"), quotePayload(fd)); return `/quotes/${q.id}?ok=1`; });
}
export async function updateQuoteAction(fd: FormData) {
  return run(fd, async (u) => { await quotes.updateQuote(u, str(fd, "id"), quotePayload(fd)); });
}
export async function draftQuoteFromOffersAction(fd: FormData) {
  return run(fd, async (u) => {
    const q = await quotes.draftQuoteFromOffers(u, str(fd, "requestId"), fd.getAll("offerIds").map(String), Number(str(fd, "margin") || 10));
    return `/quotes/${q.id}?ok=1`;
  });
}
export async function quoteWorkflowAction(fd: FormData) {
  return run(fd, async (u) => {
    const id = str(fd, "id"), op = str(fd, "op");
    if (op === "submit") await quotes.submitQuoteForApproval(u, id);
    else if (op === "approve") await quotes.decideQuote(u, id, true, str(fd, "comment"));
    else if (op === "reject") await quotes.decideQuote(u, id, false, str(fd, "comment"));
    else if (op === "accepted") await quotes.recordCustomerResponse(u, id, true, str(fd, "comment"));
    else if (op === "declined") await quotes.recordCustomerResponse(u, id, false, str(fd, "comment"));
    else if (op === "send") {
      const q = await quotes.quoteWithItems(u, id);
      const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, q.customerId) });
      const lines = q.items.map((i) => `• ${i.description} — ${Number(i.quantity)} × ${i.unitPrice} ${q.currency}`).join("\n");
      const body = `مرحباً ${c?.fullName ?? ""}،\n\nيسعدنا تقديم عرض السعر ${q.code}:\n\n${lines}\n\nالمجموع: ${q.subtotal} ${q.currency}\nالضريبة: ${q.vatAmount} ${q.currency}\nالإجمالي: ${q.total} ${q.currency}\n${q.validUntil ? `صالح حتى: ${q.validUntil}\n` : ""}${q.terms ? `\n${q.terms}\n` : ""}\nمع التحية،\nفريق Waai Travel`;
      const m = await msg.createMessageDraft(u, { channel: str(fd, "channel") === "WHATSAPP" ? "WHATSAPP" : "EMAIL", purpose: "QUOTE", customerId: q.customerId, requestId: q.requestId, quoteId: q.id, toAddress: (str(fd, "channel") === "WHATSAPP" ? c?.whatsapp ?? c?.phone : c?.email) ?? "-", subject: `عرض السعر ${q.code} — Waai Travel`, body });
      return `/messages/${m.id}?ok=1`;
    }
  });
}

/* ───────────── bookings & documents ───────────── */

const BOOKING_KEYS = ["type", "title", "supplierId", "reference", "serviceDate", "serviceEndDate", "optionDeadline", "pax", "cost", "sellPrice", "currency", "details", "assigneeId"];
export async function createBookingAction(fd: FormData) {
  return run(fd, async (u) => { await ops.createBooking(u, str(fd, "requestId"), obj(fd, BOOKING_KEYS) as never); });
}
export async function updateBookingAction(fd: FormData) {
  return run(fd, async (u) => { await ops.updateBooking(u, str(fd, "id"), obj(fd, BOOKING_KEYS) as never); });
}
export async function bookingStatusAction(fd: FormData) {
  return run(fd, async (u) => { await ops.setBookingStatus(u, str(fd, "id"), str(fd, "status") as never, str(fd, "reference") || undefined); });
}
export async function tripFileAction(fd: FormData) {
  return run(fd, async (u) => { await ops.createTripFileFromQuote(u, str(fd, "requestId")); });
}
export async function dispatchAction(fd: FormData) {
  return run(fd, async (u) => { await ops.dispatchTasks(u); });
}
export async function customerUpdateAction(fd: FormData) {
  return run(fd, async (u) => { const m = await ops.draftCustomerUpdate(u, str(fd, "requestId")); return `/messages/${m.id}?ok=1`; });
}
export async function uploadDocumentAction(fd: FormData) {
  return run(fd, async (u) => {
    const files = fd.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) throw new AppError("FILE_REQUIRED");
    for (const f of files) {
      await ops.storeDocument(u, {
        file: { name: f.name, type: f.type, bytes: Buffer.from(await f.arrayBuffer()) },
        customerId: str(fd, "customerId") || null, requestId: str(fd, "requestId") || null, bookingId: str(fd, "bookingId") || null,
        type: (str(fd, "type") || "OTHER") as never,
      });
    }
  });
}
export async function publishDocumentAction(fd: FormData) {
  return run(fd, async (u) => { await ops.publishDocument(u, str(fd, "id"), str(fd, "visible") === "1"); });
}

export async function reviseQuoteAction(fd: FormData) {
  return run(fd, async (u) => {
    const n = Number(str(fd, "count"));
    const items = Array.from({ length: n }, (_, k) => ({ unitPrice: str(fd, `price_${k}`), unitCost: str(fd, `cost_${k}`), description: str(fd, `desc_${k}`) }));
    const r = await revise.reviseAcceptedQuote(u, str(fd, "id"), { reason: str(fd, "reason"), items, terms: str(fd, "terms"), invoiceNotes: str(fd, "invoiceNotes") || undefined });
    return `/quotes/${r.quoteId}?ok=1`;
  });
}

export async function importTripAction(fd: FormData) {
  return run(fd, async (u) => {
    let data: unknown;
    try { data = JSON.parse(str(fd, "json")); } catch { throw new AppError("INVALID_JSON"); }
    const r = await importer.importTrip(u, data);
    return `/requests/${r.requestId}?ok=1`;
  });
}

/* ───────────── finance ───────────── */

export async function draftInvoiceAction(fd: FormData) {
  return run(fd, async (u) => { const inv = await fin.draftInvoiceFromQuote(u, str(fd, "requestId")); return `/finance/invoices/${inv!.id}?ok=1`; });
}
export async function createInvoiceAction(fd: FormData) {
  return run(fd, async (u) => {
    const descs = fd.getAll("itemDescription").map(String), qtys = fd.getAll("itemQuantity").map(String), prices = fd.getAll("itemUnitPrice").map(String);
    const items = descs.map((d, i) => ({ description: d, quantity: qtys[i] || "1", unitPrice: prices[i] || "0" })).filter((i) => i.description.trim());
    const inv = await fin.createInvoice(u, { ...obj(fd, ["customerId", "currency", "vatRate", "dueDate", "notes"]), requestId: str(fd, "requestId") || null, items } as never);
    return `/finance/invoices/${inv.id}?ok=1`;
  });
}
export async function invoiceWorkflowAction(fd: FormData) {
  return run(fd, async (u) => {
    const id = str(fd, "id"), op = str(fd, "op");
    if (op === "submit") await fin.submitInvoice(u, id);
    else if (op === "approve") await fin.decideInvoice(u, id, true, str(fd, "comment"));
    else if (op === "reject") await fin.decideInvoice(u, id, false, str(fd, "comment"));
    else if (op === "void") await fin.voidInvoice(u, id, str(fd, "reason") || "-");
    else if (op === "send" || op === "remind") {
      const inv = await fin.getInvoice(u, id);
      const c = inv.customer;
      const due = (Number(inv.total) - Number(inv.amountPaid)).toFixed(2);
      const body = op === "send"
        ? `مرحباً ${c.fullName}،\n\nمرفق تفاصيل الفاتورة ${inv.number}:\nالإجمالي: ${inv.total} ${inv.currency}\nالمدفوع: ${inv.amountPaid} ${inv.currency}\nالمتبقي: ${due} ${inv.currency}\n${inv.dueDate ? `تاريخ الاستحقاق: ${inv.dueDate}\n` : ""}\nمع التحية،\nحسابات Waai Travel`
        : `مرحباً ${c.fullName}،\n\nنذكّرك بأن المتبقي على الفاتورة ${inv.number} هو ${due} ${inv.currency}${inv.dueDate ? ` بتاريخ استحقاق ${inv.dueDate}` : ""}.\n\nمع التحية،\nحسابات Waai Travel`;
      const m = await msg.createMessageDraft(u, { channel: c.email ? "EMAIL" : "WHATSAPP", purpose: op === "send" ? "INVOICE" : "PAYMENT_REMINDER", customerId: c.id, requestId: inv.requestId, invoiceId: id, toAddress: c.email ?? c.whatsapp ?? c.phone ?? "-", subject: `${op === "send" ? "فاتورة" : "تذكير بالدفع"} ${inv.number}`, body });
      return `/messages/${m.id}?ok=1`;
    }
  });
}
export async function recordPaymentAction(fd: FormData) {
  return run(fd, async (u) => { await fin.recordPayment(u, obj(fd, ["payerName", "customerId", "amount", "currency", "method", "receivedAt", "reference", "bankAccount", "notes"]) as never); });
}
export async function allocateAction(fd: FormData) {
  return run(fd, async (u) => { await fin.allocatePayment(u, str(fd, "paymentId"), str(fd, "invoiceId"), Number(str(fd, "amount"))); });
}
export async function unallocateAction(fd: FormData) {
  return run(fd, async (u) => { await fin.unallocate(u, str(fd, "id")); });
}
export async function recordExpenseAction(fd: FormData) {
  return run(fd, async (u) => { await fin.recordExpense(u, obj(fd, ["description", "amount", "currency", "paidAt", "supplierId", "requestId"]) as never); });
}

/* ───────────── tasks ───────────── */

const TASK_KEYS = ["title", "description", "priority", "dueAt", "assigneeId", "departmentId", "customerId", "requestId", "bookingId", "invoiceId"];
export async function createTaskAction(fd: FormData) {
  return run(fd, async (u) => { await tasks.createTask(u, obj(fd, TASK_KEYS) as never); });
}
export async function taskStatusAction(fd: FormData) {
  return run(fd, async (u) => {
    if (str(fd, "status") === "CLAIM") await tasks.claimTask(u, str(fd, "id"));
    else await tasks.setTaskStatus(u, str(fd, "id"), str(fd, "status") as never);
  });
}
export async function reassignTaskAction(fd: FormData) {
  return run(fd, async (u) => { await tasks.updateTask(u, str(fd, "id"), { assigneeId: str(fd, "assigneeId") || null }); });
}

/* ───────────── procurement ───────────── */

export async function saveSupplierAction(fd: FormData) {
  return run(fd, async (u) => {
    const d = obj(fd, ["name", "type", "contactName", "email", "phone", "city", "notes"]) as never;
    if (str(fd, "id")) await proc.updateSupplier(u, str(fd, "id"), { ...(d as object), active: str(fd, "active") !== "0" } as never);
    else await proc.createSupplier(u, d);
  });
}
export async function addOfferAction(fd: FormData) {
  return run(fd, async (u) => { await proc.addOffer(u, obj(fd, ["supplierId", "requestId", "type", "title", "details", "serviceDate", "serviceEndDate", "price", "currency", "validUntil"]) as never); });
}
export async function offerStatusAction(fd: FormData) {
  return run(fd, async (u) => { await proc.setOfferStatus(u, str(fd, "id"), str(fd, "status") as never); });
}
export async function offerGapsAction(fd: FormData) {
  return run(fd, async (u) => { await proc.offerGaps(u, str(fd, "requestId"), true); });
}

/* ───────────── customer service ───────────── */

export async function createInquiryAction(fd: FormData) {
  return run(fd, async (u) => { const i = await svc.createInquiry(u, obj(fd, ["customerId", "requestId", "channel", "subject", "message"]) as never); return `/service/${i.id}?ok=1`; });
}
export async function inquiryAction(fd: FormData) {
  return run(fd, async (u) => {
    const id = str(fd, "id"), op = str(fd, "op");
    if (op === "escalate") await svc.escalateInquiry(u, id, str(fd, "reason") || undefined);
    else await svc.respondInquiry(u, id, str(fd, "finalReply"), op === "resolve");
    if (op === "send") {
      const i = await svc.getInquiry(u, id);
      if (!i.i.customerId) throw new AppError("NO_CUSTOMER");
      const c = await db.query.customers.findFirst({ where: eq(schema.customers.id, i.i.customerId) });
      const ch = i.i.channel === "EMAIL" ? "EMAIL" : "WHATSAPP";
      const m = await msg.createMessageDraft(u, { channel: ch, purpose: "GENERAL", customerId: i.i.customerId, requestId: i.i.requestId, toAddress: (ch === "EMAIL" ? c?.email : c?.whatsapp ?? c?.phone) ?? "-", subject: i.i.subject ?? `رد على ${i.i.code}`, body: str(fd, "finalReply") });
      return `/messages/${m.id}?ok=1`;
    }
  });
}
export async function saveArticleAction(fd: FormData) {
  return run(fd, async (u) => {
    await svc.saveArticle(u, { ...obj(fd, ["question", "answer", "category"]), keywords: str(fd, "keywords").split(",").map((k) => k.trim()).filter(Boolean), isFaq: str(fd, "isFaq") === "on" } as never, str(fd, "id") || undefined);
  });
}

/* ───────────── marketing ───────────── */

export async function saveContentAction(fd: FormData) {
  return run(fd, async (u) => {
    let body = str(fd, "body");
    const channels = fd.getAll("channels").map(String);
    if (str(fd, "draft") === "1") body = mkt.draftPost({ title: str(fd, "title"), body: str(fd, "body") || str(fd, "idea") }, channels[0] ?? "INSTAGRAM");
    await mkt.saveContent(u, { ...obj(fd, ["kind", "title", "scheduledAt", "sourceNote"]), body, channels } as never, str(fd, "id") || undefined);
  });
}
export async function contentWorkflowAction(fd: FormData) {
  return run(fd, async (u) => {
    const id = str(fd, "id"), op = str(fd, "op");
    if (op === "submit") await mkt.submitContent(u, id);
    else if (op === "approve") await mkt.decideContent(u, id, true, str(fd, "comment"));
    else if (op === "reject") await mkt.decideContent(u, id, false, str(fd, "comment"));
    else if (op === "published") await mkt.markPublished(u, id);
  });
}

/* ───────────── messages & approvals ───────────── */

export async function messageAction(fd: FormData) {
  return run(fd, async (u) => {
    const id = str(fd, "id"), op = str(fd, "op");
    if (op === "save") await msg.updateMessageDraft(u, id, { subject: str(fd, "subject"), body: str(fd, "body"), toAddress: str(fd, "toAddress") });
    else if (op === "submit") { await msg.updateMessageDraft(u, id, { subject: str(fd, "subject"), body: str(fd, "body"), toAddress: str(fd, "toAddress") }); await msg.submitMessage(u, id); }
    else if (op === "approve") await msg.decideMessage(u, id, true, str(fd, "comment"));
    else if (op === "reject") await msg.decideMessage(u, id, false, str(fd, "comment"));
    else if (op === "retry") await msg.deliver(u, id);
  });
}

export async function approvalAction(fd: FormData) {
  return run(fd, async (u) => {
    const type = str(fd, "entityType"), id = str(fd, "entityId"), approve = str(fd, "op") === "approve", comment = str(fd, "comment") || undefined;
    if (type === "QUOTE") await quotes.decideQuote(u, id, approve, comment);
    else if (type === "INVOICE") await fin.decideInvoice(u, id, approve, comment);
    else if (type === "MESSAGE") await msg.decideMessage(u, id, approve, comment);
    else if (type === "CONTENT") await mkt.decideContent(u, id, approve, comment);
    else throw new AppError("UNKNOWN_APPROVAL");
  });
}

/* ───────────── notifications ───────────── */

export async function readNotificationsAction(fd: FormData) {
  return run(fd, async (u) => {
    const id = str(fd, "id");
    await db.update(schema.notifications).set({ readAt: new Date() })
      .where(id ? and(eq(schema.notifications.id, id), eq(schema.notifications.userId, u.id)) : and(eq(schema.notifications.userId, u.id), isNull(schema.notifications.readAt)));
    const link = str(fd, "link");
    if (link.startsWith("/")) return link;
  });
}

/* ───────────── admin ───────────── */

export async function saveUserAction(fd: FormData) {
  return run(fd, async (u) => {
    await admin.saveUser(u, { ...obj(fd, ["name", "email", "phone", "role", "departmentId", "locale", "password"]), active: str(fd, "active") !== "0" } as never, str(fd, "id") || undefined);
  });
}
export async function saveIntegrationAction(fd: FormData) {
  return run(fd, async (u) => {
    const key = str(fd, "key") as integ.IntegrationKey;
    await integ.saveIntegration(u, key, str(fd, "enabled") === "on", Object.fromEntries(integ.INTEGRATIONS[key].fields.map((f) => [f, str(fd, f)])));
  });
}
export async function testIntegrationAction(fd: FormData) {
  return run(fd, async (u) => {
    const r = await integ.testIntegration(u, str(fd, "key") as integ.IntegrationKey);
    if (!r.ok) throw new AppError(`TEST_FAILED:${r.message.slice(0, 120)}`);
  });
}
export async function toggleAssistantAction(fd: FormData) {
  return run(fd, async (u) => { await admin.toggleAssistant(u, str(fd, "id"), str(fd, "enabled") === "1"); });
}
export async function runAlertsAction(fd: FormData) {
  return run(fd, async (u) => {
    const { ensure } = await import("@/server/context");
    ensure(u, "management:view");
    const { runAlerts } = await import("@/server/alerts");
    await runAlerts();
  });
}
