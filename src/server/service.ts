import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { AppError, deptIdByCode, ensure, managersOf, type Actor } from "./context";
import { notify } from "./notify";

type Category = (typeof schema.inquiryCategoryEnum.enumValues)[number];

const RULES: { cat: Category; words: string[]; weight?: number }[] = [
  { cat: "COMPLAINT", words: ["شكوى", "اشتكي", "سيء", "سيئ", "زعلان", "غير راضي", "مشكلة", "مشكله", "تأخر", "تاخر", "لم يصل", "ما وصل", "إهمال", "complaint", "bad", "terrible", "angry", "problem", "delay", "refund now"], weight: 2 },
  { cat: "CANCELLATION", words: ["إلغاء", "الغاء", "ألغي", "الغي", "استرداد", "استرجاع", "cancel", "refund"] },
  { cat: "CHANGE_REQUEST", words: ["تعديل", "تغيير", "تأجيل", "تاجيل", "تقديم", "تبديل", "change", "modify", "reschedule", "postpone"] },
  { cat: "PAYMENT", words: ["دفع", "تحويل", "حوالة", "فاتورة", "سداد", "مبلغ", "حساب بنكي", "ايبان", "آيبان", "payment", "transfer", "invoice", "iban", "pay"] },
  { cat: "DOCUMENTS", words: ["تذكرة", "التذاكر", "قسيمة", "فاوتشر", "تأشيرة", "تاشيرة", "جواز", "مستند", "ticket", "voucher", "visa", "passport", "document"] },
  { cat: "PRICE_REQUEST", words: ["سعر", "أسعار", "اسعار", "عرض", "كم التكلفة", "بكم", "باقة", "price", "quote", "cost", "package", "offer"] },
  { cat: "BOOKING_QUESTION", words: ["حجز", "حجزي", "موعد", "رحلتي", "الفندق", "الطيران", "booking", "reservation", "flight", "hotel", "check-in"] },
];

/** Customer-service assistant #1: classifies a message and estimates priority. */
export function classifyInquiry(text: string): { category: Category; priority: "LOW" | "NORMAL" | "HIGH" | "URGENT"; scores: Record<string, number> } {
  const t = text.toLowerCase();
  const scores: Record<string, number> = {};
  for (const r of RULES) {
    const hits = r.words.filter((w) => t.includes(w)).length;
    if (hits) scores[r.cat] = hits * (r.weight ?? 1);
  }
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  const category = (best?.[0] as Category) ?? "GENERAL";
  const urgentWords = ["عاجل", "ضروري", "اليوم", "الحين", "الآن", "المطار", "urgent", "asap", "today", "airport", "now"];
  const urgent = urgentWords.some((w) => t.includes(w));
  const priority = category === "COMPLAINT" ? (urgent ? "URGENT" : "HIGH") : urgent ? "HIGH" : category === "GENERAL" ? "LOW" : "NORMAL";
  return { category, priority, scores };
}

function tokenize(s: string) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2);
}

/** Customer-service assistant #2: best matching knowledge articles → suggested reply. */
export async function suggestReply(message: string, category: Category, customerName?: string | null) {
  const arts = await db.select().from(schema.knowledgeArticles);
  const words = new Set(tokenize(message));
  const ranked = arts.map((a) => {
    const kw = [...a.keywords.map((k) => k.toLowerCase()), ...tokenize(a.question)];
    const overlap = kw.filter((k) => words.has(k) || message.toLowerCase().includes(k)).length;
    const score = overlap + (a.category === category ? 2 : 0);
    return { a, score };
  }).filter((x) => x.score > 1).sort((x, y) => y.score - x.score);
  const top = ranked[0]?.a;
  const greeting = `مرحباً${customerName ? ` ${customerName}` : ""}،\n`;
  const sign = "\n\nمع التحية،\nفريق خدمة العملاء — Waai Travel";
  if (top) return { reply: greeting + top.answer + sign, articleId: top.id, matches: ranked.slice(0, 3).map((r) => ({ id: r.a.id, question: r.a.question, score: r.score })) };
  const fallback: Record<string, string> = {
    COMPLAINT: "نعتذر عن الإزعاج، تم تسجيل ملاحظتك وتحويلها للمسؤول المختص وسنعود لك خلال وقت قصير.",
    CANCELLATION: "استلمنا طلب الإلغاء، وسنراجع شروط الحجز لدى المورد ونوضح لك الرسوم والمبلغ المسترد إن وجد.",
    CHANGE_REQUEST: "استلمنا طلب التعديل، وسنتحقق من التوفر وأي فروقات في السعر ونعود لك بالتفاصيل.",
    PAYMENT: "شكراً لك، سيتحقق فريق الحسابات من الدفعة ونرسل لك التأكيد فور مطابقتها.",
    DOCUMENTS: "سنرسل لك المستندات المطلوبة فور جاهزيتها واعتمادها.",
    PRICE_REQUEST: "يسعدنا تجهيز عرض سعر لك، نرجو تزويدنا بالوجهة والتواريخ وعدد المسافرين.",
    BOOKING_QUESTION: "سنراجع تفاصيل حجزك ونفيدك بالمعلومات المطلوبة.",
    GENERAL: "شكراً لتواصلك، سنرد عليك في أقرب وقت.",
  };
  return { reply: greeting + fallback[category] + sign, articleId: null, matches: [] };
}

export const inquiryInput = z.object({
  customerId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  requestId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  channel: z.enum(["CALL", "EMAIL", "WHATSAPP", "MEETING", "NOTE", "SMS"]).default("WHATSAPP"),
  subject: z.string().trim().max(300).optional().nullable(),
  message: z.string().trim().min(2).max(10000),
});

export async function createInquiry(actor: Actor, raw: z.input<typeof inquiryInput>) {
  ensure(actor, "service:write");
  const d = inquiryInput.parse(raw);
  const cls = classifyInquiry(`${d.subject ?? ""} ${d.message}`);
  const customer = d.customerId ? await db.query.customers.findFirst({ where: eq(schema.customers.id, d.customerId) }) : null;
  const sug = await suggestReply(d.message, cls.category, customer?.fullName);
  const code = await nextCode("inquiry");
  const [i] = await db.insert(schema.inquiries).values({
    ...d, subject: d.subject ?? null, code, category: cls.category, priority: cls.priority, suggestedReply: sug.reply,
  }).returning();
  if (d.customerId) {
    await db.insert(schema.interactions).values({ customerId: d.customerId, requestId: d.requestId, type: d.channel, direction: "IN", subject: d.subject ?? null, body: d.message, userId: actor.id });
  }
  await audit({ userId: actor.id, action: "CREATE", entityType: "inquiry", entityId: i.id, customerId: d.customerId, summary: `${i.code} ${i.category}` });
  if (cls.category === "COMPLAINT") await escalateInquiry(actor, i.id, "تصنيف تلقائي: شكوى");
  return i;
}

/** Customer-service assistant #3: routes a complaint to the responsible employee (request owner → dept managers). */
export async function escalateInquiry(actor: Actor, id: string, reason?: string) {
  ensure(actor, "service:write");
  const i = await db.query.inquiries.findFirst({ where: eq(schema.inquiries.id, id) });
  if (!i) throw new AppError("NOT_FOUND");
  let target: string | null = null;
  if (i.requestId) target = (await db.query.requests.findFirst({ where: eq(schema.requests.id, i.requestId) }))?.assigneeId ?? null;
  if (!target && i.customerId) {
    const latest = await db.select().from(schema.requests).where(eq(schema.requests.customerId, i.customerId)).orderBy(desc(schema.requests.updatedAt)).limit(1);
    target = latest[0]?.assigneeId ?? null;
  }
  const csDept = await deptIdByCode("CUSTOMER_SERVICE");
  if (!target) target = (await managersOf(csDept))[0]?.id ?? null;
  await db.update(schema.inquiries).set({ status: "ESCALATED", assigneeId: target, updatedAt: new Date() }).where(eq(schema.inquiries.id, id));
  await db.insert(schema.tasks).values({
    title: `معالجة ${i.category === "COMPLAINT" ? "شكوى" : "استفسار"} ${i.code}`, description: `${reason ?? ""}\n\n${i.message}`.trim(),
    priority: i.priority === "LOW" ? "NORMAL" : i.priority, dueAt: new Date(Date.now() + (i.priority === "URGENT" ? 2 : 8) * 3_600_000),
    assigneeId: target, departmentId: csDept, customerId: i.customerId, requestId: i.requestId, createdById: actor.id, autoKey: `inquiry:${id}`,
  }).onConflictDoNothing();
  if (target) await notify({ userId: target, type: "INQUIRY_ESCALATED", severity: i.priority === "URGENT" ? "CRITICAL" : "WARNING", title: `تم تحويل ${i.code} إليك`, body: i.message.slice(0, 200), entityType: "inquiry", entityId: id, link: `/service/${id}`, dedupeKey: `escalate:${id}:${target}` });
  await audit({ userId: actor.id, action: "ESCALATE", entityType: "inquiry", entityId: id, customerId: i.customerId, summary: reason });
  return target;
}

export async function respondInquiry(actor: Actor, id: string, finalReply: string, resolve: boolean) {
  ensure(actor, "service:write");
  const i = await db.query.inquiries.findFirst({ where: eq(schema.inquiries.id, id) });
  if (!i) throw new AppError("NOT_FOUND");
  await db.update(schema.inquiries).set({
    finalReply, status: resolve ? "RESOLVED" : "IN_PROGRESS", firstResponseAt: i.firstResponseAt ?? new Date(),
    resolvedAt: resolve ? new Date() : null, assigneeId: i.assigneeId ?? actor.id, updatedAt: new Date(),
  }).where(eq(schema.inquiries.id, id));
  await audit({ userId: actor.id, action: resolve ? "RESOLVE" : "RESPOND", entityType: "inquiry", entityId: id, customerId: i.customerId, summary: finalReply.slice(0, 100) });
}

export async function listInquiries(actor: Actor, status?: string) {
  ensure(actor, "service:read");
  return db.select({ i: schema.inquiries, customerName: schema.customers.fullName, assigneeName: schema.users.name }).from(schema.inquiries)
    .leftJoin(schema.customers, eq(schema.customers.id, schema.inquiries.customerId))
    .leftJoin(schema.users, eq(schema.users.id, schema.inquiries.assigneeId))
    .where(status ? eq(schema.inquiries.status, status as never) : undefined)
    .orderBy(desc(schema.inquiries.createdAt)).limit(300);
}

export const articleInput = z.object({
  question: z.string().trim().min(3).max(500),
  answer: z.string().trim().min(3).max(5000),
  category: z.enum(["BOOKING_QUESTION", "PRICE_REQUEST", "CHANGE_REQUEST", "CANCELLATION", "PAYMENT", "DOCUMENTS", "COMPLAINT", "GENERAL"]).default("GENERAL"),
  keywords: z.array(z.string().trim().min(1)).default([]),
  isFaq: z.boolean().default(false),
});

export async function saveArticle(actor: Actor, raw: z.input<typeof articleInput>, id?: string) {
  ensure(actor, "service:write");
  const d = articleInput.parse(raw);
  const [a] = id
    ? await db.update(schema.knowledgeArticles).set({ ...d, updatedAt: new Date() }).where(eq(schema.knowledgeArticles.id, id)).returning()
    : await db.insert(schema.knowledgeArticles).values(d).returning();
  await audit({ userId: actor.id, action: id ? "UPDATE" : "CREATE", entityType: "knowledge", entityId: a.id, summary: a.question });
  return a;
}

export async function listArticles(actor: Actor) {
  ensure(actor, "service:read");
  return db.select().from(schema.knowledgeArticles).orderBy(desc(schema.knowledgeArticles.updatedAt));
}

export async function serviceStats() {
  const r = await db.execute<{ category: string; n: number; open: number }>(sql`
    select category, count(*)::int n, count(*) filter (where status in ('NEW','IN_PROGRESS','ESCALATED'))::int open from inquiries group by category`);
  return r.rows;
}

export async function getInquiry(actor: Actor, id: string) {
  ensure(actor, "service:read");
  const [row] = await db.select({ i: schema.inquiries, customerName: schema.customers.fullName }).from(schema.inquiries)
    .leftJoin(schema.customers, eq(schema.customers.id, schema.inquiries.customerId)).where(and(eq(schema.inquiries.id, id)));
  if (!row) throw new AppError("NOT_FOUND");
  return row;
}
