import { sql } from "drizzle-orm";
import { db } from "@/db";
import { STAGE_SLA_DAYS, STAGES } from "@/lib/workflow";
import { deptIdByCode } from "./context";
import { notifyOwnerOrManagers } from "./notify";
import { sweepOfferExpiry } from "./procurement";

type Row = Record<string, unknown> & { id: string };
const day = () => new Date().toISOString().slice(0, 10);

/**
 * Runs every alert rule. Idempotent per day thanks to dedupe keys, so it is safe
 * to call from a cron every 15–60 minutes (GET /api/cron/alerts?key=CRON_SECRET).
 */
export async function runAlerts() {
  const counts: Record<string, number> = {};
  const bump = (k: string, created: boolean) => { if (created) counts[k] = (counts[k] ?? 0) + 1; };
  const sales = await deptIdByCode("SALES");
  const ops = await deptIdByCode("OPERATIONS");
  const fin = await deptIdByCode("FINANCE");
  const proc = await deptIdByCode("PROCUREMENT");
  const cs = await deptIdByCode("CUSTOMER_SERVICE");

  // 1. Customer waiting for a reply: new inquiries without a first response after 2h; open requests without contact for 48h
  const lateInq = await db.execute<Row & { code: string; assignee_id: string | null }>(sql`
    select id, code, assignee_id from inquiries where status in ('NEW','ESCALATED') and first_response_at is null and created_at < now() - interval '2 hours'`);
  for (const r of lateInq.rows) bump("LATE_REPLY", await notifyOwnerOrManagers(r.assignee_id, cs, {
    type: "LATE_REPLY", severity: "WARNING", title: `تأخر الرد على العميل: ${r.code}`, entityType: "inquiry", entityId: r.id, link: `/service/${r.id}`, dedupeKey: `late_reply:${r.id}:${day()}`,
  }));
  const quiet = await db.execute<Row & { code: string; assignee_id: string | null; department_id: string | null }>(sql`
    select id, code, assignee_id, department_id from requests where status = 'OPEN'
      and coalesce(last_customer_contact_at, created_at) < now() - interval '48 hours' and stage in ('QUOTE_REQUESTED','QUOTE_REVIEW','CUSTOMER_ACCEPTED')`);
  for (const r of quiet.rows) bump("LATE_REPLY", await notifyOwnerOrManagers(r.assignee_id, r.department_id, {
    type: "LATE_REPLY", severity: "WARNING", title: `لم يتم التواصل مع العميل منذ يومين: ${r.code}`, entityType: "request", entityId: r.id, link: `/requests/${r.id}`, dedupeKey: `quiet:${r.id}:${day()}`,
  }));

  // 2. Upcoming travel (7 days, 3 days, tomorrow)
  const soon = await db.execute<Row & { code: string; assignee_id: string | null; d: number }>(sql`
    select id, code, assignee_id, (departure_date - current_date)::int d from requests
    where status = 'OPEN' and departure_date between current_date and current_date + 7`);
  for (const r of soon.rows) {
    const bucket = r.d <= 1 ? "1" : r.d <= 3 ? "3" : "7";
    bump("TRAVEL_SOON", await notifyOwnerOrManagers(r.assignee_id, ops, {
      type: "TRAVEL_SOON", severity: r.d <= 1 ? "CRITICAL" : "WARNING", title: `اقتراب موعد السفر (${r.d} يوم): ${r.code}`, entityType: "request", entityId: r.id, link: `/requests/${r.id}`, dedupeKey: `travel_soon:${r.id}:${bucket}`,
    }));
  }

  // 3. Missing booking documents within 5 days of travel
  const noDocs = await db.execute<Row & { code: string; assignee_id: string | null }>(sql`
    select r.id, r.code, r.assignee_id from requests r where r.status = 'OPEN' and r.departure_date between current_date and current_date + 5
      and not exists (select 1 from documents d where d.request_id = r.id and d.type in ('E_TICKET','HOTEL_VOUCHER'))`);
  for (const r of noDocs.rows) bump("MISSING_DOCS", await notifyOwnerOrManagers(r.assignee_id, ops, {
    type: "MISSING_DOCS", severity: "CRITICAL", title: `مستندات الحجز غير مكتملة: ${r.code}`, entityType: "request", entityId: r.id, link: `/requests/${r.id}`, dedupeKey: `missing_docs:${r.id}:${day()}`,
  }));

  // 4. Overdue payments
  const overdue = await db.execute<Row & { number: string; due: string }>(sql`
    select id, number, (total - amount_paid)::text due from invoices where status in ('ISSUED','PARTIALLY_PAID') and due_date < current_date`);
  for (const r of overdue.rows) bump("PAYMENT_OVERDUE", await notifyOwnerOrManagers(null, fin, {
    type: "PAYMENT_OVERDUE", severity: "WARNING", title: `دفعة متأخرة: ${r.number} (${r.due})`, entityType: "invoice", entityId: r.id, link: `/finance/invoices/${r.id}`, dedupeKey: `overdue:${r.id}:${day()}`,
  }));

  // 5. Quote expiry + sales follow-up assistant: sent quotes with no answer for 3 days
  await db.execute(sql`update quotes set status = 'EXPIRED' where status in ('APPROVED','SENT') and valid_until < current_date`);
  const expiring = await db.execute<Row & { code: string; prepared_by_id: string | null }>(sql`
    select id, code, prepared_by_id from quotes where status in ('APPROVED','SENT') and valid_until between current_date and current_date + 2`);
  for (const r of expiring.rows) bump("QUOTE_EXPIRING", await notifyOwnerOrManagers(r.prepared_by_id, sales, {
    type: "QUOTE_EXPIRING", severity: "WARNING", title: `عرض السعر ${r.code} تنتهي صلاحيته قريباً`, entityType: "quote", entityId: r.id, link: `/quotes`, dedupeKey: `quote_exp:${r.id}`,
  }));
  const waiting = await db.execute<Row & { code: string; prepared_by_id: string | null }>(sql`
    select id, code, prepared_by_id from quotes where status = 'SENT' and sent_at < now() - interval '3 days'`);
  for (const r of waiting.rows) bump("QUOTE_FOLLOWUP", await notifyOwnerOrManagers(r.prepared_by_id, sales, {
    type: "QUOTE_FOLLOWUP", title: `تابع العميل: لا رد على العرض ${r.code} منذ 3 أيام`, entityType: "quote", entityId: r.id, link: `/quotes`, dedupeKey: `quote_follow:${r.id}:${day()}`,
  }));

  // 6. Overdue tasks
  const lateTasks = await db.execute<Row & { title: string; assignee_id: string | null; department_id: string | null }>(sql`
    select id, title, assignee_id, department_id from tasks where status in ('TODO','IN_PROGRESS','BLOCKED') and due_at < now()`);
  for (const r of lateTasks.rows) bump("TASK_OVERDUE", await notifyOwnerOrManagers(r.assignee_id, r.department_id, {
    type: "TASK_OVERDUE", severity: "WARNING", title: `مهمة متأخرة: ${r.title}`, entityType: "task", entityId: r.id, link: `/tasks`, dedupeKey: `task_late:${r.id}:${day()}`,
  }));

  // 7. Unconfirmed bookings: service within 7 days or hold deadline within 24h
  const unconf = await db.execute<Row & { code: string; title: string; assignee_id: string | null }>(sql`
    select id, code, title, assignee_id from bookings where status in ('PENDING','ON_HOLD')
      and (service_date < now() + interval '7 days' or option_deadline < now() + interval '24 hours')`);
  for (const r of unconf.rows) bump("BOOKING_UNCONFIRMED", await notifyOwnerOrManagers(r.assignee_id, ops, {
    type: "BOOKING_UNCONFIRMED", severity: "CRITICAL", title: `حجز غير مؤكد: ${r.code} ${r.title}`, entityType: "booking", entityId: r.id, link: `/bookings`, dedupeKey: `unconf:${r.id}:${day()}`,
  }));

  // Requests stuck beyond stage SLA → management
  const mgmt = await deptIdByCode("MANAGEMENT");
  for (const st of STAGES) {
    const stuck = await db.execute<Row & { code: string }>(sql`
      select id, code from requests where status = 'OPEN' and stage = ${st} and stage_entered_at < now() - (${STAGE_SLA_DAYS[st]} || ' days')::interval`);
    for (const r of stuck.rows) bump("STAGE_SLA", await notifyOwnerOrManagers(null, mgmt, {
      type: "STAGE_SLA", title: `الطلب ${r.code} متأخر في مرحلته`, entityType: "request", entityId: r.id, link: `/requests/${r.id}`, dedupeKey: `sla:${r.id}:${st}`,
    }));
  }

  // Supplier offers expiring (procurement assistant #3)
  const exp = await sweepOfferExpiry(48);
  for (const r of exp) bump("OFFER_EXPIRING", await notifyOwnerOrManagers(r.o.receivedById, proc, {
    type: "OFFER_EXPIRING", severity: "WARNING", title: `عرض المورد ${r.supplierName} ينتهي خلال 48 ساعة: ${r.o.title}`, entityType: "supplier_offer", entityId: r.o.id, link: `/procurement`, dedupeKey: `offer_exp:${r.o.id}`,
  }));

  return counts;
}
