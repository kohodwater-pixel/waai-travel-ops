import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { STAGE_SLA_DAYS } from "@/lib/workflow";
import { ensure, type Actor } from "./context";

export type ReportFilter = { from?: string; to?: string; userId?: string; departmentId?: string };

function range(f: ReportFilter) {
  const from = f.from ? new Date(f.from) : new Date(Date.now() - 30 * 86_400_000);
  const to = f.to ? new Date(new Date(f.to).getTime() + 86_400_000) : new Date(Date.now() + 86_400_000);
  return { from, to };
}

/** KPI block of the management dashboard. All numbers come straight from the database. */
export async function dashboardKpis(actor: Actor, f: ReportFilter = {}) {
  ensure(actor, "reports:view");
  const { from, to } = range(f);
  const userCond = f.userId ? sql`and assignee_id = ${f.userId}` : sql``;
  const deptCond = f.departmentId ? sql`and department_id = ${f.departmentId}` : sql``;
  const r = await db.execute<Record<string, string>>(sql`
    select
      (select count(*) from customers)::int total_customers,
      (select count(*) from customers where created_at between ${from} and ${to})::int new_customers,
      (select count(*) from requests where created_at between ${from} and ${to} ${userCond} ${deptCond})::int incoming_requests,
      (select count(*) from quotes where sent_at between ${from} and ${to})::int quotes_sent,
      (select count(*) from bookings where status in ('CONFIRMED','TICKETED') and coalesce(confirmed_at, updated_at) between ${from} and ${to})::int bookings_confirmed,
      (select count(*) from bookings where status in ('PENDING','ON_HOLD'))::int bookings_in_progress,
      (select coalesce(sum(amount),0) from payments where received_at between ${from} and ${to})::text collected,
      (select coalesce(sum(total - amount_paid),0) from invoices where status in ('ISSUED','PARTIALLY_PAID'))::text receivable,
      (select coalesce(sum(subtotal),0) from invoices where status in ('ISSUED','PARTIALLY_PAID','PAID') and issue_date between ${from}::date and ${to}::date)::text revenue_ex_vat,
      (select coalesce(sum(b.cost),0) from bookings b join invoices i on i.request_id = b.request_id
         where b.status <> 'CANCELLED' and i.status in ('ISSUED','PARTIALLY_PAID','PAID') and i.issue_date between ${from}::date and ${to}::date)::text cost_of_sales,
      (select count(*) from tasks where status in ('TODO','IN_PROGRESS','BLOCKED') and due_at < now() ${userCond} ${deptCond})::int overdue_tasks,
      (select count(*) from approvals where status = 'PENDING')::int pending_approvals`);
  const k = r.rows[0];
  const revenue = Number(k.revenue_ex_vat), cost = Number(k.cost_of_sales);
  return {
    totalCustomers: Number(k.total_customers), newCustomers: Number(k.new_customers), incomingRequests: Number(k.incoming_requests),
    quotesSent: Number(k.quotes_sent), bookingsConfirmed: Number(k.bookings_confirmed), bookingsInProgress: Number(k.bookings_in_progress),
    collected: Number(k.collected), receivable: Number(k.receivable), revenue, cost, profit: revenue - cost,
    overdueTasks: Number(k.overdue_tasks), pendingApprovals: Number(k.pending_approvals),
  };
}

export async function requestsByStage(actor: Actor) {
  ensure(actor, "reports:view");
  const r = await db.execute<{ stage: string; n: number }>(sql`select stage, count(*)::int n from requests where status = 'OPEN' group by stage`);
  return r.rows;
}

export async function monthlySeries(actor: Actor, f: ReportFilter = {}) {
  ensure(actor, "reports:view");
  const { from, to } = range({ from: f.from ?? new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10), to: f.to });
  const r = await db.execute<{ m: string; requests: number; collected: string; invoiced: string }>(sql`
    with months as (select to_char(d, 'YYYY-MM') m from generate_series(date_trunc('month', ${from}::timestamptz), ${to}::timestamptz, interval '1 month') d)
    select m.m,
      (select count(*) from requests where to_char(created_at,'YYYY-MM') = m.m)::int requests,
      (select coalesce(sum(amount),0) from payments where to_char(received_at,'YYYY-MM') = m.m)::text collected,
      (select coalesce(sum(total),0) from invoices where status in ('ISSUED','PARTIALLY_PAID','PAID') and to_char(issue_date,'YYYY-MM') = m.m)::text invoiced
    from months m order by m.m`);
  return r.rows.map((x) => ({ month: x.m, requests: Number(x.requests), collected: Number(x.collected), invoiced: Number(x.invoiced) }));
}

export async function employeePerformance(actor: Actor, f: ReportFilter = {}) {
  ensure(actor, "reports:view");
  const { from, to } = range(f);
  const deptCond = f.departmentId ? sql`and u.department_id = ${f.departmentId}` : sql``;
  const r = await db.execute<{ id: string; name: string; dept: string | null; done: number; open: number; late: number; requests: number; won: number; avg_hours: string | null }>(sql`
    select u.id, u.name, d.name_ar dept,
      (select count(*) from tasks t where t.assignee_id = u.id and t.status = 'DONE' and t.completed_at between ${from} and ${to})::int done,
      (select count(*) from tasks t where t.assignee_id = u.id and t.status in ('TODO','IN_PROGRESS','BLOCKED'))::int open,
      (select count(*) from tasks t where t.assignee_id = u.id and t.status in ('TODO','IN_PROGRESS','BLOCKED') and t.due_at < now())::int late,
      (select count(*) from requests r where r.assignee_id = u.id and r.created_at between ${from} and ${to})::int requests,
      (select count(*) from quotes q where q.prepared_by_id = u.id and q.status = 'ACCEPTED' and q.responded_at between ${from} and ${to})::int won,
      (select round(avg(extract(epoch from (t.completed_at - t.created_at))/3600)::numeric, 1) from tasks t where t.assignee_id = u.id and t.status = 'DONE' and t.completed_at between ${from} and ${to})::text avg_hours
    from users u left join departments d on d.id = u.department_id where u.active ${deptCond} order by done desc`);
  return r.rows;
}

export async function departmentPerformance(actor: Actor, f: ReportFilter = {}) {
  ensure(actor, "reports:view");
  const { from, to } = range(f);
  const r = await db.execute<{ id: string; code: string; name_ar: string; name_en: string; done: number; open: number; late: number; on_time_pct: string | null }>(sql`
    select d.id, d.code, d.name_ar, d.name_en,
      (select count(*) from tasks t where t.department_id = d.id and t.status = 'DONE' and t.completed_at between ${from} and ${to})::int done,
      (select count(*) from tasks t where t.department_id = d.id and t.status in ('TODO','IN_PROGRESS','BLOCKED'))::int open,
      (select count(*) from tasks t where t.department_id = d.id and t.status in ('TODO','IN_PROGRESS','BLOCKED') and t.due_at < now())::int late,
      (select round(100.0 * count(*) filter (where t.completed_at <= coalesce(t.due_at, t.completed_at)) / nullif(count(*),0))
         from tasks t where t.department_id = d.id and t.status = 'DONE' and t.completed_at between ${from} and ${to})::text on_time_pct
    from departments d order by d.sort_order`);
  return r.rows;
}

/** Management assistant #1: what got done in the period. */
export async function completedSummary(actor: Actor, f: ReportFilter = {}) {
  ensure(actor, "management:view");
  const { from, to } = range({ from: f.from ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), to: f.to });
  const tasks = await db.select({ t: schema.tasks, userName: schema.users.name }).from(schema.tasks)
    .leftJoin(schema.users, eq(schema.users.id, schema.tasks.assigneeId))
    .where(and(eq(schema.tasks.status, "DONE"), sql`${schema.tasks.completedAt} between ${from} and ${to}`)).orderBy(desc(schema.tasks.completedAt));
  const events = await db.execute<{ action: string; entity_type: string; n: number }>(sql`
    select action, entity_type, count(*)::int n from audit_logs where created_at between ${from} and ${to}
      and action in ('CREATE','APPROVE','STAGE_CHANGE','SEND','ALLOCATE','STATUS_CHANGE') group by action, entity_type order by n desc`);
  return { from, to, tasks, events: events.rows };
}

/** Management assistant #2: late work & operational problems. */
export async function issuesMonitor(actor: Actor) {
  ensure(actor, "management:view");
  const lateTasks = await db.execute<{ id: string; title: string; due_at: Date; assignee: string | null; dept: string | null }>(sql`
    select t.id, t.title, t.due_at, u.name assignee, d.name_ar dept from tasks t left join users u on u.id = t.assignee_id left join departments d on d.id = t.department_id
    where t.status in ('TODO','IN_PROGRESS','BLOCKED') and t.due_at < now() order by t.due_at limit 100`);
  const stuck = (await Promise.all(Object.entries(STAGE_SLA_DAYS).map(async ([stage, days]) => (await db.execute<{ id: string; code: string; title: string; stage: string; days: string }>(sql`
    select id, code, title, stage, round(extract(epoch from now() - stage_entered_at)/86400, 1)::text days from requests
    where status = 'OPEN' and stage = ${stage} and stage_entered_at < now() - (${days} || ' days')::interval`)).rows))).flat();
  const unconfirmed = await db.execute<{ id: string; code: string; title: string; service_date: Date | null }>(sql`
    select id, code, title, service_date from bookings where status in ('PENDING','ON_HOLD') and service_date < now() + interval '7 days' order by service_date`);
  const blocked = await db.execute<{ id: string; title: string }>(sql`select id, title from tasks where status = 'BLOCKED' limit 50`);
  const failedMsgs = await db.execute<{ id: string; subject: string | null; error: string | null }>(sql`select id, subject, error from outbound_messages where status = 'FAILED' order by created_at desc limit 20`);
  return { lateTasks: lateTasks.rows, stuckRequests: stuck, unconfirmedBookings: unconfirmed.rows, blockedTasks: blocked.rows, failedMessages: failedMsgs.rows };
}

/** Management assistant #3: one ranked list of what needs a decision or action now. */
export async function priorities(actor: Actor) {
  ensure(actor, "management:view");
  const items: { kind: string; title: string; link: string; score: number; due?: Date | null }[] = [];
  const appr = await db.select().from(schema.approvals).where(eq(schema.approvals.status, "PENDING"));
  for (const a of appr) {
    const ageH = (Date.now() - a.createdAt.getTime()) / 3_600_000;
    items.push({ kind: "APPROVAL", title: a.title, link: "/approvals", score: 60 + Math.min(30, ageH) + (a.entityType === "QUOTE" || a.entityType === "INVOICE" ? 10 : 0) });
  }
  const urgentTasks = await db.execute<{ id: string; title: string; priority: string; due_at: Date | null }>(sql`
    select id, title, priority, due_at from tasks where status in ('TODO','IN_PROGRESS','BLOCKED') and (priority in ('HIGH','URGENT') or due_at < now() + interval '24 hours')`);
  for (const t of urgentTasks.rows) {
    const overdueH = t.due_at ? (Date.now() - new Date(t.due_at).getTime()) / 3_600_000 : 0;
    items.push({ kind: "TASK", title: t.title, link: "/tasks", due: t.due_at, score: (t.priority === "URGENT" ? 70 : t.priority === "HIGH" ? 50 : 30) + Math.max(-20, Math.min(40, overdueH)) });
  }
  const trips = await db.execute<{ id: string; code: string; title: string; d: number }>(sql`
    select id, code, title, (departure_date - current_date)::int d from requests where status = 'OPEN' and departure_date between current_date and current_date + 3 and stage not in ('CONFIRMED_DOCUMENTS','CLOSED_FOLLOWUP')`);
  for (const r of trips.rows) items.push({ kind: "TRIP_AT_RISK", title: `${r.code} — السفر بعد ${r.d} يوم والطلب لم يكتمل`, link: `/requests/${r.id}`, score: 95 - r.d * 5 });
  const complaints = await db.execute<{ id: string; code: string }>(sql`select id, code from inquiries where category = 'COMPLAINT' and status in ('NEW','ESCALATED','IN_PROGRESS')`);
  for (const c of complaints.rows) items.push({ kind: "COMPLAINT", title: `شكوى مفتوحة ${c.code}`, link: `/service/${c.id}`, score: 80 });
  return items.sort((a, b) => b.score - a.score).slice(0, 50).map((i) => ({ ...i, score: Math.round(i.score) }));
}

export async function stageDurations(actor: Actor) {
  ensure(actor, "reports:view");
  const r = await db.execute<{ stage: string; avg_days: string; n: number }>(sql`
    select stage, round(avg(extract(epoch from coalesce(left_at, now()) - entered_at)/86400)::numeric, 2)::text avg_days, count(*)::int n
    from stage_history group by stage`);
  return r.rows;
}
