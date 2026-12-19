import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { departmentWithAssistants } from "@/server/admin";
import { MISSING_LABELS } from "@/server/assistants/sales";
import { suggestMatches, receivables } from "@/server/finance";
import { sweepOfferExpiry } from "@/server/procurement";
import { frequentQuestions, contentIdeas } from "@/server/marketing";
import { completedSummary, issuesMonitor, priorities } from "@/server/management";
import { listInquiries } from "@/server/service";
import { listTasks } from "@/server/tasks";
import { requestScope } from "@/server/context";
import { ActionForm, Badge, Card, Empty, Flash, Input, PageHeader, Stat, toneFor, LinkButton } from "@/components/ui";
import { allocateAction, customerUpdateAction, dispatchAction, draftInvoiceAction, offerGapsAction, saveContentAction, toggleAssistantAction, tripFileAction } from "@/app/actions";

type Ctx = Awaited<ReturnType<typeof pageCtx>>;

export default async function DepartmentPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SP> }) {
  const { code } = await params;
  const c = await pageCtx(undefined, await searchParams);
  const { t, locale, allow, user } = c;
  const dept = await departmentWithAssistants(code.toUpperCase()).catch(() => notFound());
  const [staff, open] = await Promise.all([
    db.select({ id: schema.users.id, name: schema.users.name, role: schema.users.role }).from(schema.users).where(and(eq(schema.users.departmentId, dept.id), eq(schema.users.active, true))),
    listTasks(user, { departmentId: dept.id, status: ["TODO", "IN_PROGRESS", "BLOCKED"] }),
  ]);
  const late = open.filter((x) => x.t.dueAt && x.t.dueAt < new Date()).length;
  const unassigned = open.filter((x) => !x.t.assigneeId).length;
  const back = `/departments/${code}`;
  return (
    <>
      <PageHeader title={locale === "ar" ? dept.nameAr : dept.nameEn} subtitle={`${staff.length} ${locale === "ar" ? "موظف" : "staff"} · ${dept.assistants.length} ${t("assistants")}`}
        actions={<LinkButton href={`/tasks?scope=team`} variant="secondary">{t("tasks")}</LinkButton>} />
      <Flash {...c.flash} />
      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label={t("openCount")} value={open.length} />
        <Stat label={t("late")} value={late} tone={late ? "brand" : "ink"} />
        <Stat label={locale === "ar" ? "غير مسندة" : "Unassigned"} value={unassigned} tone={unassigned ? "amber" : "ink"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        {dept.assistants.map((a) => (
          <Card key={a.id} title={<span className="flex items-center gap-2">{locale === "ar" ? a.nameAr : a.nameEn}{!a.enabled && <Badge tone="gray">{locale === "ar" ? "موقوف" : "Off"}</Badge>}</span>}
            actions={allow("settings:manage") && <ActionForm action={toggleAssistantAction} hidden={{ id: a.id, enabled: a.enabled ? "0" : "1", back }} label={a.enabled ? "⏸" : "▶"} variant="ghost" size="sm" />}>
            <p className="mb-4 text-sm text-ink-500">{locale === "ar" ? a.descriptionAr : a.descriptionEn}</p>
            {a.enabled ? <AssistantPanel k={a.key} c={c} back={back} /> : <Empty>{locale === "ar" ? "هذا المساعد موقوف" : "This assistant is turned off"}</Empty>}
          </Card>
        ))}
      </div>
      <Card title={locale === "ar" ? "فريق الإدارة" : "Team"} className="mt-6">
        {staff.length === 0 ? <Empty>{t("empty")}</Empty> : <div className="flex flex-wrap gap-2">{staff.map((s) => <Badge key={s.id} tone="gray">{s.name} · {c.e("role", s.role)}</Badge>)}</div>}
      </Card>
    </>
  );
}

function Row({ href, children, right }: { href?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-2 py-2 text-sm">
      <div className="min-w-0 flex-1">{href ? <Link href={href} className="hover:underline">{children}</Link> : children}</div>
      {right}
    </li>
  );
}

async function AssistantPanel({ k, c, back }: { k: string; c: Ctx; back: string }) {
  const { t, e, user, allow, money, dateTime, locale } = c;
  const scope = requestScope(user);
  const none = <Empty>{locale === "ar" ? "لا يوجد ما يحتاج تدخل الآن" : "Nothing needs attention"}</Empty>;
  const can = (p: Parameters<typeof allow>[0]) => allow(p);

  switch (k) {
    case "sales.request_analyzer": {
      if (!can("requests:read")) return null;
      const rows = await db.select().from(schema.requests).where(and(eq(schema.requests.status, "OPEN"), inArray(schema.requests.stage, ["QUOTE_REQUESTED", "QUOTE_REVIEW"]), scope)).limit(50);
      const incomplete = rows.filter((r) => ((r.analysis as { missing?: string[] })?.missing ?? []).length > 0);
      return incomplete.length ? <ul className="divide-y divide-ink-100">{incomplete.slice(0, 8).map((r) => {
        const a = r.analysis as { missing: string[]; completeness: number };
        return <Row key={r.id} href={`/requests/${r.id}`} right={<span className="text-xs num text-ink-500">{a.completeness}%</span>}>
          <span className="num text-xs text-ink-400">{r.code} </span>{r.title}
          <div className="mt-0.5 flex flex-wrap gap-1">{a.missing.map((m) => <Badge key={m} tone="amber">{MISSING_LABELS[m]?.[locale]}</Badge>)}</div>
        </Row>;
      })}</ul> : none;
    }
    case "sales.quote_drafter": {
      if (!can("requests:read")) return null;
      const rows = await db.execute<{ id: string; code: string; title: string; offers: number }>(sql`
        select r.id, r.code, r.title, (select count(*) from supplier_offers o where o.request_id = r.id and o.status = 'ACTIVE')::int offers
        from requests r where r.status = 'OPEN' and r.stage = 'QUOTE_REQUESTED' and not exists (select 1 from quotes q where q.request_id = r.id)
        ${scope ? sql`and r.id in (select id from requests where ${scope})` : sql``} order by r.created_at limit 10`);
      return rows.rows.length ? <ul className="divide-y divide-ink-100">{rows.rows.map((r) => (
        <Row key={r.id} href={`/requests/${r.id}`} right={r.offers ? <Badge tone="green">{r.offers} {t("offers")}</Badge> : <Badge tone="gray">0</Badge>}>
          <span className="num text-xs text-ink-400">{r.code} </span>{r.title}
        </Row>))}</ul> : none;
    }
    case "sales.quote_followup": {
      if (!can("quotes:read")) return null;
      const rows = await db.execute<{ id: string; code: string; title: string; sent_at: Date | null; valid_until: string | null; status: string }>(sql`
        select id, code, title, sent_at, valid_until::text, status from quotes
        where (status = 'SENT' and sent_at < now() - interval '3 days') or (status in ('APPROVED','SENT') and valid_until <= current_date + 2) order by valid_until nulls last limit 10`);
      return rows.rows.length ? <ul className="divide-y divide-ink-100">{rows.rows.map((q) => (
        <Row key={q.id} href={`/quotes/${q.id}`} right={<span className="text-xs text-brand-600">{q.valid_until ?? dateTime(q.sent_at)}</span>}>
          <span className="num text-xs text-ink-400">{q.code} </span>{q.title}
        </Row>))}</ul> : none;
    }
    case "ops.trip_file": {
      if (!can("bookings:read")) return null;
      const rows = await db.execute<{ id: string; code: string; title: string }>(sql`
        select r.id, r.code, r.title from requests r where r.status = 'OPEN' and exists (select 1 from quotes q where q.request_id = r.id and q.status = 'ACCEPTED')
          and not exists (select 1 from bookings b where b.request_id = r.id) limit 10`);
      return rows.rows.length ? <ul className="divide-y divide-ink-100">{rows.rows.map((r) => (
        <Row key={r.id} href={`/requests/${r.id}`} right={can("bookings:write") && <ActionForm action={tripFileAction} hidden={{ requestId: r.id, back }} label={t("tripFile")} size="sm" />}>
          <span className="num text-xs text-ink-400">{r.code} </span>{r.title}
        </Row>))}</ul> : none;
    }
    case "ops.task_dispatcher": {
      const opsDept = await db.query.departments.findFirst({ where: eq(schema.departments.code, "OPERATIONS") });
      const n = opsDept ? (await db.select({ id: schema.tasks.id }).from(schema.tasks).where(and(eq(schema.tasks.departmentId, opsDept.id), isNull(schema.tasks.assigneeId), inArray(schema.tasks.status, ["TODO", "IN_PROGRESS"])))).length : 0;
      return (
        <div className="space-y-3">
          <div className="text-3xl font-semibold num">{n}</div>
          <div className="text-sm text-ink-500">{locale === "ar" ? "مهمة عمليات غير مسندة" : "unassigned operations tasks"}</div>
          {can("tasks:assign") && n > 0 && <ActionForm action={dispatchAction} hidden={{ back }} label={t("dispatch")} />}
        </div>
      );
    }
    case "ops.customer_updates": {
      if (!can("requests:read")) return null;
      const rows = await db.select().from(schema.requests).where(and(eq(schema.requests.status, "OPEN"), sql`${schema.requests.departureDate} between current_date and current_date + 14`, scope)).limit(10);
      return rows.length ? <ul className="divide-y divide-ink-100">{rows.map((r) => (
        <Row key={r.id} href={`/requests/${r.id}`} right={can("messages:write") && <ActionForm action={customerUpdateAction} hidden={{ requestId: r.id, back }} label={t("draftUpdate")} variant="secondary" size="sm" />}>
          <span className="num text-xs text-ink-400">{r.code} </span>{r.title}<div className="text-xs text-ink-500">✈ {c.date(r.departureDate)}</div>
        </Row>))}</ul> : none;
    }
    case "cs.classifier":
    case "cs.reply_suggester":
    case "cs.escalation": {
      if (!can("service:read")) return null;
      const status = k === "cs.escalation" ? "ESCALATED" : "NEW";
      const rows = await listInquiries(user, status);
      return rows.length ? <ul className="divide-y divide-ink-100">{rows.slice(0, 8).map(({ i, customerName, assigneeName }) => (
        <Row key={i.id} href={`/service/${i.id}`} right={<Badge tone={toneFor(i.category === "COMPLAINT" ? "COMPLAINT" : i.priority)}>{e("inquiryCategory", i.category)}</Badge>}>
          <span className="num text-xs text-ink-400">{i.code} </span>{customerName ?? "—"}
          <div className="line-clamp-1 text-xs text-ink-500">{k === "cs.reply_suggester" ? i.suggestedReply : k === "cs.escalation" ? `→ ${assigneeName ?? "—"}` : i.message}</div>
        </Row>))}</ul> : none;
    }
    case "fin.invoice_drafter": {
      if (!can("finance:read")) return null;
      const rows = await db.execute<{ id: string; code: string; title: string; total: string; currency: string }>(sql`
        select r.id, r.code, r.title, q.total::text, q.currency from requests r join quotes q on q.request_id = r.id and q.status = 'ACCEPTED'
        where not exists (select 1 from invoices i where i.quote_id = q.id and i.status <> 'VOID') limit 10`);
      return rows.rows.length ? <ul className="divide-y divide-ink-100">{rows.rows.map((r) => (
        <Row key={r.id} href={`/requests/${r.id}`} right={can("invoices:write") && <ActionForm action={draftInvoiceAction} hidden={{ requestId: r.id, back }} label={t("draftInvoice")} size="sm" />}>
          <span className="num text-xs text-ink-400">{r.code} </span>{r.title}<div className="text-xs num">{money(r.total, r.currency)}</div>
        </Row>))}</ul> : none;
    }
    case "fin.payment_matcher": {
      if (!can("payments:allocate")) return null;
      const s = (await suggestMatches(user)).filter((x) => x.candidates.length);
      return s.length ? <ul className="divide-y divide-ink-100">{s.slice(0, 6).map((p) => {
        const best = p.candidates[0];
        return <Row key={p.paymentId} right={<ActionForm action={allocateAction} hidden={{ paymentId: p.paymentId, invoiceId: best.invoiceId, back }} label={t("allocate")} size="sm"><Input name="amount" defaultValue={(Math.min(p.freeCents, best.dueCents) / 100).toFixed(2)} className="w-24 py-1 text-xs" dir="ltr" /></ActionForm>}>
          <b>{p.payerName}</b> <span className="num text-xs">{money(p.freeCents / 100, p.currency)}</span>
          <div className="text-xs text-ink-500">→ {best.number} · {best.customerName} · {t("score")} {best.score}%</div>
        </Row>;
      })}</ul> : none;
    }
    case "fin.receivables": {
      if (!can("finance:read")) return null;
      const r = await receivables(user);
      return r.length ? <ul className="divide-y divide-ink-100">{r.slice(0, 8).map((x) => (
        <Row key={x.customer_id} href={`/customers/${x.customer_id}?tab=finance`} right={<span className="num text-sm font-semibold">{money(x.due)}</span>}>
          {x.full_name}{Number(x.overdue) > 0 && <div className="text-xs text-brand-600">{t("overdue")}: <span className="num">{money(x.overdue)}</span></div>}
        </Row>))}</ul> : none;
    }
    case "proc.offer_collector": {
      if (!can("procurement:read")) return null;
      const rows = await db.execute<{ id: string; code: string; title: string; missing: string[] }>(sql`
        select r.id, r.code, r.title, array(select s from jsonb_array_elements_text(r.services) s
          where not exists (select 1 from supplier_offers o where o.request_id = r.id and o.type::text = s and o.status in ('ACTIVE','SELECTED'))) missing
        from requests r where r.status = 'OPEN' and r.stage = 'QUOTE_REQUESTED' limit 30`);
      const list = rows.rows.filter((r) => r.missing.length);
      return list.length ? <ul className="divide-y divide-ink-100">{list.slice(0, 8).map((r) => (
        <Row key={r.id} href={`/requests/${r.id}`} right={can("procurement:read") && <ActionForm action={offerGapsAction} hidden={{ requestId: r.id, back }} label="＋" variant="secondary" size="sm" />}>
          <span className="num text-xs text-ink-400">{r.code} </span>{r.title}
          <div className="mt-0.5 flex flex-wrap gap-1">{r.missing.map((m) => <Badge key={m} tone="amber">{e("bookingType", m)}</Badge>)}</div>
        </Row>))}</ul> : none;
    }
    case "proc.offer_comparer": {
      if (!can("procurement:read")) return null;
      const rows = await db.execute<{ id: string; code: string; title: string; n: number }>(sql`
        select r.id, r.code, r.title, count(o.*)::int n from requests r join supplier_offers o on o.request_id = r.id and o.status = 'ACTIVE'
        where r.status = 'OPEN' group by r.id having count(o.*) > 1 order by n desc limit 10`);
      return rows.rows.length ? <ul className="divide-y divide-ink-100">{rows.rows.map((r) => (
        <Row key={r.id} href={`/requests/${r.id}`} right={<Badge tone="blue">{r.n}</Badge>}><span className="num text-xs text-ink-400">{r.code} </span>{r.title}</Row>))}</ul> : none;
    }
    case "proc.expiry_watch": {
      if (!can("procurement:read")) return null;
      const rows = await sweepOfferExpiry(72);
      return rows.length ? <ul className="divide-y divide-ink-100">{rows.map(({ o, supplierName }) => (
        <Row key={o.id} href="/procurement" right={<span className="text-xs text-brand-600">{dateTime(o.validUntil)}</span>}>{supplierName} — {o.title}</Row>))}</ul> : none;
    }
    case "mkt.faq_collector": {
      if (!can("marketing:read")) return null;
      const f = await frequentQuestions(user);
      return f.length ? <ul className="divide-y divide-ink-100">{f.slice(0, 6).map((x) => (
        <Row key={x.category} right={<span className="num text-sm">{x.count}</span>}>
          {e("inquiryCategory", x.category)}<div className="text-xs text-ink-500">{x.topTerms.slice(0, 5).map((tt) => tt.term).join(" · ")}</div>
        </Row>))}</ul> : none;
    }
    case "mkt.content_ideas": {
      if (!can("marketing:read")) return null;
      const ideas = await contentIdeas(user);
      return <ul className="divide-y divide-ink-100">{ideas.slice(0, 6).map((idea, i) => (
        <Row key={i} right={can("marketing:write") && <ActionForm action={saveContentAction} hidden={{ kind: "POST", title: idea.title, idea: idea.body, sourceNote: idea.sourceNote, draft: "1", back, channels: idea.channels[0] }} label={t("useIdea")} variant="secondary" size="sm" />}>
          {idea.title}<div className="text-xs text-ink-500">{idea.sourceNote}</div>
        </Row>))}</ul>;
    }
    case "mkt.post_drafter": {
      if (!can("marketing:read")) return null;
      const rows = await db.select().from(schema.contentItems).where(inArray(schema.contentItems.status, ["DRAFT", "PENDING_APPROVAL", "APPROVED"])).limit(8);
      return rows.length ? <ul className="divide-y divide-ink-100">{rows.map((p) => <Row key={p.id} href="/marketing" right={<Badge tone={toneFor(p.status)}>{e("contentStatus", p.status)}</Badge>}>{p.title}</Row>)}</ul> : none;
    }
    case "mgmt.daily_summary": {
      if (!can("management:view")) return null;
      const s = await completedSummary(user);
      return (
        <div className="space-y-3">
          <div className="text-3xl font-semibold num">{s.tasks.length}</div>
          <div className="text-sm text-ink-500">{locale === "ar" ? "مهمة منجزة خلال آخر 24 ساعة" : "tasks completed in the last 24h"}</div>
          <ul className="divide-y divide-ink-100">{s.tasks.slice(0, 5).map(({ t: task, userName }) => <Row key={task.id}>{task.title}<div className="text-xs text-ink-500">{userName}</div></Row>)}</ul>
          <div className="flex flex-wrap gap-1">{s.events.slice(0, 8).map((ev, i) => <Badge key={i} tone="gray">{ev.action} {ev.entity_type}: {ev.n}</Badge>)}</div>
        </div>
      );
    }
    case "mgmt.issues_monitor": {
      if (!can("management:view")) return null;
      const s = await issuesMonitor(user);
      return (
        <ul className="divide-y divide-ink-100 text-sm">
          <Row href="/tasks?scope=team&overdue=1" right={<b className="num text-brand-600">{s.lateTasks.length}</b>}>{t("overdueTasks")}</Row>
          <Row href="/requests?view=list" right={<b className="num text-brand-600">{s.stuckRequests.length}</b>}>{t("stuckRequests")}</Row>
          <Row href="/bookings?status=PENDING" right={<b className="num text-brand-600">{s.unconfirmedBookings.length}</b>}>{t("unconfirmedBookings")}</Row>
          <Row href="/tasks?scope=team&status=BLOCKED" right={<b className="num">{s.blockedTasks.length}</b>}>{t("blockedTasks")}</Row>
          <Row href="/messages?status=FAILED" right={<b className="num">{s.failedMessages.length}</b>}>{t("failedMessages")}</Row>
        </ul>
      );
    }
    case "mgmt.priorities": {
      if (!can("management:view")) return null;
      const p = await priorities(user);
      return p.length ? <ol className="divide-y divide-ink-100">{p.slice(0, 8).map((x, i) => (
        <Row key={i} href={x.link} right={<span className="num text-xs text-ink-400">{x.score}</span>}><span className="text-xs text-ink-400 num">{i + 1}. </span>{x.title}</Row>))}</ol> : none;
    }
  }
  return null;
}
