import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { AppError, deptIdByCode, ensure, type Actor } from "./context";
import { notifyOwnerOrManagers } from "./notify";

const STOP = new Set(["هل", "في", "من", "على", "عن", "الى", "إلى", "ما", "متى", "كيف", "كم", "هذا", "هذه", "مع", "او", "أو", "لو", "ابغى", "ابي", "عندكم", "the", "and", "for", "you", "what", "how", "can", "with", "your", "are", "this"]);

/** Marketing assistant #1: groups customer questions into recurring themes. */
export async function frequentQuestions(actor: Actor, days = 90) {
  ensure(actor, "marketing:read");
  const rows = await db.execute<{ category: string; message: string; subject: string | null }>(sql`
    select category, message, subject from inquiries where created_at > now() - (${days} || ' days')::interval`);
  const byCat = new Map<string, { count: number; terms: Map<string, number>; samples: string[] }>();
  for (const r of rows.rows) {
    const g = byCat.get(r.category) ?? { count: 0, terms: new Map<string, number>(), samples: [] as string[] };
    g.count++;
    if (g.samples.length < 3) g.samples.push((r.subject ? `${r.subject}: ` : "") + r.message.slice(0, 140));
    for (const w of `${r.subject ?? ""} ${r.message}`.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/)) {
      if (w.length < 3 || STOP.has(w)) continue;
      g.terms.set(w, (g.terms.get(w) ?? 0) + 1);
    }
    byCat.set(r.category, g);
  }
  return [...byCat.entries()].map(([category, g]) => ({
    category, count: g.count, samples: g.samples,
    topTerms: [...g.terms.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([term, n]) => ({ term, n })),
  })).sort((a, b) => b.count - a.count);
}

/** Marketing assistant #2: content ideas based on real demand (top destinations & frequent questions). */
export async function contentIdeas(actor: Actor) {
  ensure(actor, "marketing:read");
  const dest = await db.execute<{ destination: string; n: number }>(sql`
    select destination, count(*)::int n from requests where destination is not null and created_at > now() - interval '120 days'
    group by destination order by n desc limit 5`);
  const faqs = await frequentQuestions(actor);
  const month = new Date().getMonth();
  const season = [11, 0, 1].includes(month) ? "الشتاء" : [2, 3, 4].includes(month) ? "الربيع" : [5, 6, 7].includes(month) ? "الصيف" : "الخريف";
  const ideas: { title: string; body: string; sourceNote: string; channels: string[] }[] = [];
  for (const d of dest.rows) {
    ideas.push({
      title: `دليل سريع: رحلتك إلى ${d.destination}`,
      body: `أفضل وقت للزيارة، أهم الأماكن، ونصائح الحجز المبكر إلى ${d.destination}.`,
      sourceNote: `${d.n} طلب على ${d.destination} خلال آخر 4 أشهر`, channels: ["INSTAGRAM", "SNAPCHAT", "TIKTOK"],
    });
  }
  for (const f of faqs.slice(0, 3)) {
    ideas.push({
      title: `سؤال يتكرر: ${f.topTerms.slice(0, 3).map((t) => t.term).join(" / ")}`,
      body: `منشور يجيب على أكثر سؤال يصلنا في فئة ${f.category}.`, sourceNote: `${f.count} استفسار في هذه الفئة`, channels: ["INSTAGRAM", "X"],
    });
  }
  ideas.push({ title: `عروض ${season} مع Waai Travel`, body: `باقات موسم ${season} للعائلات والأفراد.`, sourceNote: "موسمي", channels: ["INSTAGRAM", "SNAPCHAT", "WHATSAPP"] });
  return ideas;
}

/** Marketing assistant #3: turns an idea into a ready post draft (needs approval before publishing). */
export function draftPost(idea: { title: string; body?: string | null }, channel: string) {
  const hashtags = "#WaaiTravel #سفر #سياحة";
  const short = channel === "X" || channel === "TIKTOK";
  const body = short
    ? `${idea.title} ✈️\n${idea.body ?? ""}\nاحجز معنا الحين 👇\n${hashtags}`
    : `${idea.title}\n\n${idea.body ?? ""}\n\n✅ أسعار واضحة\n✅ متابعة قبل وأثناء الرحلة\n✅ فريق يتكلم لغتك\n\nللحجز والاستفسار تواصل معنا على واتساب.\n${hashtags}`;
  return body;
}

export const contentInput = z.object({
  kind: z.enum(["IDEA", "POST", "CAMPAIGN"]).default("POST"),
  title: z.string().trim().min(2).max(300),
  body: z.string().max(10000).optional().nullable(),
  channels: z.array(z.string()).default([]),
  scheduledAt: z.string().optional().nullable().transform((v) => (v ? new Date(v) : null)),
  sourceNote: z.string().max(500).optional().nullable(),
});

export async function saveContent(actor: Actor, raw: z.input<typeof contentInput>, id?: string) {
  ensure(actor, "marketing:write");
  const d = contentInput.parse(raw);
  if (id) {
    const before = await db.query.contentItems.findFirst({ where: eq(schema.contentItems.id, id) });
    if (!before) throw new AppError("NOT_FOUND");
    if (["APPROVED", "PUBLISHED"].includes(before.status)) throw new AppError("CONTENT_LOCKED");
    const [after] = await db.update(schema.contentItems).set({ ...d, status: before.status === "IDEA" && d.body ? "DRAFT" : before.status, updatedAt: new Date() }).where(eq(schema.contentItems.id, id)).returning();
    await audit({ userId: actor.id, action: "UPDATE", entityType: "content", entityId: id, before, after });
    return after;
  }
  const [c] = await db.insert(schema.contentItems).values({ ...d, status: d.kind === "IDEA" ? "IDEA" : "DRAFT", ownerId: actor.id }).returning();
  await audit({ userId: actor.id, action: "CREATE", entityType: "content", entityId: c.id, summary: c.title });
  return c;
}

export async function submitContent(actor: Actor, id: string) {
  ensure(actor, "marketing:write");
  const c = await db.query.contentItems.findFirst({ where: eq(schema.contentItems.id, id) });
  if (!c) throw new AppError("NOT_FOUND");
  if (!c.body) throw new AppError("CONTENT_EMPTY");
  const dept = await deptIdByCode("MARKETING");
  await db.update(schema.contentItems).set({ status: "PENDING_APPROVAL", updatedAt: new Date() }).where(eq(schema.contentItems.id, id));
  await db.insert(schema.approvals).values({ entityType: "CONTENT", entityId: id, title: `اعتماد منشور: ${c.title}`, requiredRole: "DEPT_MANAGER", departmentId: dept, requestedById: actor.id });
  await notifyOwnerOrManagers(null, dept, { type: "APPROVAL_NEEDED", title: `منشور بانتظار الاعتماد: ${c.title}`, entityType: "content", entityId: id, link: "/approvals", dedupeKey: `approve:content:${id}` });
  await audit({ userId: actor.id, action: "SUBMIT_APPROVAL", entityType: "content", entityId: id, summary: c.title });
}

export async function decideContent(actor: Actor, id: string, approve: boolean, comment?: string) {
  ensure(actor, "marketing:approve");
  const c = await db.query.contentItems.findFirst({ where: eq(schema.contentItems.id, id) });
  if (!c || c.status !== "PENDING_APPROVAL") throw new AppError("CONTENT_NOT_PENDING");
  await db.update(schema.contentItems).set({ status: approve ? "APPROVED" : "DRAFT", approvedById: approve ? actor.id : null, updatedAt: new Date() }).where(eq(schema.contentItems.id, id));
  await db.update(schema.approvals).set({ status: approve ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), comment: comment ?? null })
    .where(and(eq(schema.approvals.entityType, "CONTENT"), eq(schema.approvals.entityId, id), eq(schema.approvals.status, "PENDING")));
  await audit({ userId: actor.id, action: approve ? "APPROVE" : "REJECT", entityType: "content", entityId: id, summary: comment });
}

export async function markPublished(actor: Actor, id: string) {
  ensure(actor, "marketing:write");
  const c = await db.query.contentItems.findFirst({ where: eq(schema.contentItems.id, id) });
  if (!c || c.status !== "APPROVED") throw new AppError("CONTENT_NOT_APPROVED");
  await db.update(schema.contentItems).set({ status: "PUBLISHED", updatedAt: new Date() }).where(eq(schema.contentItems.id, id));
  await audit({ userId: actor.id, action: "PUBLISH", entityType: "content", entityId: id, summary: c.title });
}

export async function listContent(actor: Actor) {
  ensure(actor, "marketing:read");
  return db.select().from(schema.contentItems).orderBy(desc(schema.contentItems.updatedAt)).limit(300);
}
