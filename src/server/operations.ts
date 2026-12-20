import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import path from "path";
import { mkdir, writeFile, readFile } from "fs/promises";
import { randomUUID } from "crypto";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { AppError, assertCustomerVisible, deptIdByCode, ensure, seesAll, type Actor } from "./context";
import { getRequestForActor } from "./crm";
import { notify } from "./notify";

/* ───────────── Bookings ───────────── */

export const bookingInput = z.object({
  type: z.enum(["FLIGHT", "HOTEL", "TRANSPORT", "VISA", "TOUR", "INSURANCE", "OTHER"]),
  title: z.string().trim().min(2).max(300),
  supplierId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  reference: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
  serviceDate: z.string().optional().nullable().transform(riyadhDate),
  serviceEndDate: z.string().optional().nullable().transform(riyadhDate),
  optionDeadline: z.string().optional().nullable().transform(riyadhDate),
  pax: z.coerce.number().int().min(1).default(1),
  cost: z.coerce.number().nonnegative().default(0),
  sellPrice: z.coerce.number().nonnegative().default(0),
  currency: z.string().length(3).default("SAR"),
  details: z.string().max(5000).optional().nullable(),
  assigneeId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
});

/** Form datetime-local values carry no zone: they are Riyadh time. */
function riyadhDate(v?: string | null) {
  if (!v) return null;
  return new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? `${v}:00+03:00` : v);
}

export async function createBooking(actor: Actor, requestId: string, raw: z.input<typeof bookingInput>) {
  ensure(actor, "bookings:write");
  const req = await getRequestForActor(actor, requestId);
  const d = bookingInput.parse(raw);
  return db.transaction(async (tx) => {
    const code = await nextCode("booking", tx);
    const [b] = await tx.insert(schema.bookings).values({
      ...d, code, requestId, customerId: req.customerId, cost: String(d.cost), sellPrice: String(d.sellPrice),
      details: d.details ?? null, assigneeId: d.assigneeId ?? actor.id,
    }).returning();
    await audit({ userId: actor.id, action: "CREATE", entityType: "booking", entityId: b.id, customerId: req.customerId, summary: `${b.code} ${b.type} ${b.title}`, after: b }, tx);
    return b;
  });
}

export async function updateBooking(actor: Actor, bookingId: string, raw: z.input<typeof bookingInput>) {
  ensure(actor, "bookings:write");
  const before = await getBooking(actor, bookingId);
  const d = bookingInput.parse(raw);
  const [after] = await db.update(schema.bookings).set({
    ...d, cost: String(d.cost), sellPrice: String(d.sellPrice), details: d.details ?? null, updatedAt: new Date(),
  }).where(eq(schema.bookings.id, bookingId)).returning();
  await audit({ userId: actor.id, action: "UPDATE", entityType: "booking", entityId: bookingId, customerId: before.customerId, before, after });
  return after;
}

export async function setBookingStatus(actor: Actor, bookingId: string, status: "PENDING" | "ON_HOLD" | "CONFIRMED" | "TICKETED" | "CANCELLED", reference?: string) {
  ensure(actor, "bookings:write");
  const b = await getBooking(actor, bookingId);
  const confirmed = status === "CONFIRMED" || status === "TICKETED";
  if (confirmed && !(reference || b.reference)) throw new AppError("REFERENCE_REQUIRED");
  const [after] = await db.update(schema.bookings).set({
    status, reference: reference || b.reference, confirmedAt: confirmed ? (b.confirmedAt ?? new Date()) : null, updatedAt: new Date(),
  }).where(eq(schema.bookings.id, bookingId)).returning();
  await audit({ userId: actor.id, action: "STATUS_CHANGE", entityType: "booking", entityId: bookingId, customerId: b.customerId, summary: `${b.code}: ${b.status} → ${status}`, before: b, after });
  return after;
}

export async function getBooking(actor: Actor, bookingId: string) {
  ensure(actor, "bookings:read");
  const b = await db.query.bookings.findFirst({ where: eq(schema.bookings.id, bookingId) });
  if (!b) throw new AppError("NOT_FOUND");
  if (b.requestId) await getRequestForActor(actor, b.requestId);
  else await assertCustomerVisible(actor, b.customerId);
  return b;
}

export async function listBookings(actor: Actor, opts: { status?: string; from?: Date; to?: Date; requestId?: string } = {}) {
  ensure(actor, "bookings:read");
  const conds = [];
  if (opts.status) conds.push(eq(schema.bookings.status, opts.status as never));
  if (opts.requestId) conds.push(eq(schema.bookings.requestId, opts.requestId));
  if (opts.from) conds.push(sql`${schema.bookings.serviceDate} >= ${opts.from}`);
  if (opts.to) conds.push(sql`${schema.bookings.serviceDate} < ${opts.to}`);
  if (!seesAll(actor)) {
    const or = [eq(schema.bookings.assigneeId, actor.id), eq(schema.requests.assigneeId, actor.id), eq(schema.requests.createdById, actor.id)];
    if (actor.departmentId) or.push(eq(schema.requests.departmentId, actor.departmentId));
    conds.push(sql`(${sql.join(or, sql` OR `)})`);
  }
  return db.select({ b: schema.bookings, customerName: schema.customers.fullName, requestCode: schema.requests.code, supplierName: schema.suppliers.name })
    .from(schema.bookings)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.bookings.customerId))
    .leftJoin(schema.requests, eq(schema.requests.id, schema.bookings.requestId))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.bookings.supplierId))
    .where(and(...conds)).orderBy(asc(schema.bookings.serviceDate)).limit(500);
}

/** Operations assistant #1: creates the trip file — one pending booking per line of the accepted quote. */
export async function createTripFileFromQuote(actor: Actor, requestId: string) {
  ensure(actor, "bookings:write");
  const req = await getRequestForActor(actor, requestId);
  const quote = await db.query.quotes.findFirst({ where: and(eq(schema.quotes.requestId, requestId), eq(schema.quotes.status, "ACCEPTED")) });
  if (!quote) throw new AppError("NEEDS_ACCEPTED_QUOTE");
  const items = await db.select().from(schema.quoteItems).where(eq(schema.quoteItems.quoteId, quote.id)).orderBy(asc(schema.quoteItems.sortOrder));
  const existing = await db.select({ id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.requestId, requestId));
  if (existing.length) throw new AppError("TRIP_FILE_EXISTS");
  const offerIds = items.map((i) => i.supplierOfferId).filter(Boolean) as string[];
  const offers = offerIds.length ? await db.select().from(schema.supplierOffers).where(inArray(schema.supplierOffers.id, offerIds)) : [];
  const created = [];
  for (const it of items) {
    const offer = offers.find((o) => o.id === it.supplierOfferId);
    const qty = Number(it.quantity);
    created.push(await createBooking(actor, requestId, {
      type: it.type, title: it.description, supplierId: offer?.supplierId ?? null,
      serviceDate: offer?.serviceDate ?? req.departureDate ?? null, serviceEndDate: offer?.serviceEndDate ?? req.returnDate ?? null,
      pax: Math.max(1, req.adults + req.children), cost: Number(it.unitCost) * qty, sellPrice: Number(it.unitPrice) * qty, currency: quote.currency,
    }));
  }
  await audit({ userId: actor.id, action: "TRIP_FILE", entityType: "request", entityId: requestId, customerId: req.customerId, summary: `${created.length} bookings from ${quote.code}` });
  return created;
}

/** Operations assistant #2: assigns unassigned operations tasks to the least-loaded active operations employee. */
export async function dispatchTasks(actor: Actor) {
  ensure(actor, "tasks:assign");
  const opsDept = await deptIdByCode("OPERATIONS");
  if (!opsDept) return [];
  const staff = await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)
    .where(and(eq(schema.users.departmentId, opsDept), eq(schema.users.active, true), inArray(schema.users.role, ["OPERATIONS", "EMPLOYEE", "DEPT_MANAGER"])));
  if (!staff.length) throw new AppError("NO_OPERATIONS_STAFF");
  const load = await db.execute<{ assignee_id: string; n: number }>(sql`
    select assignee_id, count(*)::int n from tasks where status in ('TODO','IN_PROGRESS','BLOCKED') and assignee_id is not null group by assignee_id`);
  const counts = new Map(staff.map((s) => [s.id, 0]));
  for (const r of load.rows) if (counts.has(r.assignee_id)) counts.set(r.assignee_id, Number(r.n));
  const open = await db.select().from(schema.tasks)
    .where(and(eq(schema.tasks.departmentId, opsDept), isNull(schema.tasks.assigneeId), inArray(schema.tasks.status, ["TODO", "IN_PROGRESS"])))
    .orderBy(asc(schema.tasks.dueAt));
  const assigned: { taskId: string; userId: string }[] = [];
  for (const t of open) {
    const [uid] = [...counts.entries()].sort((a, b) => a[1] - b[1])[0];
    await db.update(schema.tasks).set({ assigneeId: uid, updatedAt: new Date() }).where(eq(schema.tasks.id, t.id));
    counts.set(uid, (counts.get(uid) ?? 0) + 1);
    assigned.push({ taskId: t.id, userId: uid });
    await notify({ userId: uid, type: "TASK_ASSIGNED", title: `مهمة جديدة: ${t.title}`, entityType: "task", entityId: t.id, link: `/tasks` });
  }
  await audit({ userId: actor.id, action: "DISPATCH", entityType: "task", summary: `${assigned.length} tasks assigned` });
  return assigned;
}

/** Operations assistant #3: drafts a customer update about the trip's status (needs approval before sending). */
export async function draftCustomerUpdate(actor: Actor, requestId: string) {
  ensure(actor, "messages:write");
  const req = await getRequestForActor(actor, requestId);
  const customer = await db.query.customers.findFirst({ where: eq(schema.customers.id, req.customerId) });
  const bookings = await db.select().from(schema.bookings).where(and(eq(schema.bookings.requestId, requestId), ne(schema.bookings.status, "CANCELLED"))).orderBy(asc(schema.bookings.serviceDate));
  const STATUS_AR: Record<string, string> = { PENDING: "قيد التنفيذ", ON_HOLD: "محجوز مبدئياً", CONFIRMED: "مؤكد", TICKETED: "تم إصدار التذكرة", CANCELLED: "ملغي" };
  const TYPE_AR: Record<string, string> = { FLIGHT: "طيران", HOTEL: "فندق", TRANSPORT: "نقل", VISA: "تأشيرة", TOUR: "جولة", INSURANCE: "تأمين", OTHER: "خدمة" };
  const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "—");
  const lines = bookings.map((b) => `• ${TYPE_AR[b.type]}: ${b.title} — ${fmt(b.serviceDate)} — ${STATUS_AR[b.status]}${b.reference ? ` (${b.reference})` : ""}`);
  const daysLeft = req.departureDate ? Math.ceil((new Date(req.departureDate).getTime() - Date.now()) / 86_400_000) : null;
  const body = [
    `مرحباً ${customer?.fullName ?? ""}،`,
    `نود إطلاعك على آخر تحديثات رحلتك (${req.code}${req.destination ? ` — ${req.destination}` : ""}):`,
    ...(lines.length ? lines : ["• جاري تنفيذ الحجوزات وسنوافيك بالتأكيدات قريباً."]),
    daysLeft != null && daysLeft >= 0 ? `\nموعد السفر بعد ${daysLeft} يوم (${req.departureDate}).` : "",
    "\nلأي استفسار نحن في خدمتك.\nفريق Waai Travel",
  ].filter(Boolean).join("\n");
  const { createMessageDraft } = await import("./messages");
  return createMessageDraft(actor, {
    channel: customer?.email ? "EMAIL" : "WHATSAPP", purpose: "STATUS_UPDATE", financial: false,
    customerId: req.customerId, requestId, toAddress: customer?.email ?? customer?.whatsapp ?? customer?.phone ?? "",
    subject: `تحديث رحلتك ${req.code}`, body,
  });
}

/* ───────────── Documents ───────────── */

const UPLOAD_DIR = () => path.resolve(process.env.UPLOAD_DIR ?? "./storage/uploads");
const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];

export async function storeDocument(actor: Actor, input: {
  file: { name: string; type: string; bytes: Buffer };
  customerId?: string | null; requestId?: string | null; bookingId?: string | null; invoiceId?: string | null;
  type: (typeof schema.docTypeEnum.enumValues)[number];
}) {
  ensure(actor, "documents:write");
  if (input.file.bytes.length > MAX_BYTES) throw new AppError("FILE_TOO_LARGE");
  if (!ALLOWED.includes(input.file.type)) throw new AppError("FILE_TYPE_NOT_ALLOWED");
  let customerId = input.customerId ?? null;
  if (input.bookingId) customerId = (await getBooking(actor, input.bookingId)).customerId;
  if (input.requestId) customerId = (await getRequestForActor(actor, input.requestId)).customerId;
  if (!customerId) throw new AppError("DOCUMENT_TARGET_REQUIRED");
  await assertCustomerVisible(actor, customerId);
  const key = `${new Date().getFullYear()}/${randomUUID()}${path.extname(input.file.name).toLowerCase().slice(0, 8)}`;
  const full = path.join(UPLOAD_DIR(), key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, input.file.bytes);
  const [doc] = await db.insert(schema.documents).values({
    customerId, requestId: input.requestId ?? null, bookingId: input.bookingId ?? null, invoiceId: input.invoiceId ?? null,
    type: input.type, fileName: input.file.name.slice(0, 200), storageKey: key, mimeType: input.file.type,
    sizeBytes: input.file.bytes.length, uploadedById: actor.id,
  }).returning();
  await audit({ userId: actor.id, action: "UPLOAD", entityType: "document", entityId: doc.id, customerId, summary: `${doc.type}: ${doc.fileName}` });
  return doc;
}

/** Making a document visible in the customer portal is a publish action that needs permission (approval). */
export async function publishDocument(actor: Actor, documentId: string, visible: boolean) {
  ensure(actor, "documents:publish");
  const d = await db.query.documents.findFirst({ where: eq(schema.documents.id, documentId) });
  if (!d) throw new AppError("NOT_FOUND");
  if (d.customerId) await assertCustomerVisible(actor, d.customerId);
  await db.update(schema.documents).set({ visibleToCustomer: visible, approvedById: visible ? actor.id : null }).where(eq(schema.documents.id, documentId));
  await audit({ userId: actor.id, action: visible ? "PUBLISH" : "UNPUBLISH", entityType: "document", entityId: documentId, customerId: d.customerId, summary: d.fileName });
}

export async function readDocumentFile(doc: typeof schema.documents.$inferSelect) {
  const full = path.join(UPLOAD_DIR(), doc.storageKey);
  if (!full.startsWith(UPLOAD_DIR())) throw new AppError("BAD_PATH");
  return readFile(full);
}

export async function documentForActor(actor: Actor, documentId: string) {
  const d = await db.query.documents.findFirst({ where: eq(schema.documents.id, documentId) });
  if (!d) throw new AppError("NOT_FOUND");
  if (d.customerId) await assertCustomerVisible(actor, d.customerId);
  return d;
}

