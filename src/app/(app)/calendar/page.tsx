import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listTasks } from "@/server/tasks";
import { listBookings } from "@/server/operations";
import { listRequests } from "@/server/crm";
import { can } from "@/lib/rbac";
import { Card, PageHeader, LinkButton, cx } from "@/components/ui";

export default async function CalendarPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("tasks:read", await searchParams);
  const { t, user, locale } = c;
  const m = c.one("m") ?? new Date().toISOString().slice(0, 7);
  const [y, mo] = m.split("-").map(Number);
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const last = new Date(Date.UTC(y, mo, 1));
  const [tasks, bookings, reqs] = await Promise.all([
    listTasks(user, { status: ["TODO", "IN_PROGRESS", "BLOCKED", "DONE"] }),
    can(user.role, "bookings:read", user.deptCode) ? listBookings(user, { from: first, to: last }) : [],
    can(user.role, "requests:read", user.deptCode) ? listRequests(user, { status: "OPEN" }) : [],
  ]);
  type Ev = { label: string; href: string; kind: "task" | "booking" | "trip" };
  const byDay = new Map<string, Ev[]>();
  const push = (d: Date | string | null, ev: Ev) => { if (!d) return; const k = new Date(d).toISOString().slice(0, 10); if (k < first.toISOString().slice(0, 10) || k >= last.toISOString().slice(0, 10)) return; byDay.set(k, [...(byDay.get(k) ?? []), ev]); };
  for (const x of tasks) push(x.t.dueAt, { label: x.t.title, href: x.t.requestId ? `/requests/${x.t.requestId}` : "/tasks", kind: "task" });
  for (const x of bookings) push(x.b.serviceDate, { label: `${x.b.code} ${x.b.title}`, href: x.b.requestId ? `/requests/${x.b.requestId}` : "/bookings", kind: "booking" });
  for (const x of reqs) push(x.r.departureDate, { label: `✈ ${x.r.code} ${x.customerName}`, href: `/requests/${x.r.id}`, kind: "trip" });
  const startPad = (first.getUTCDay() + 1) % 7; // week starts Saturday
  const days = (last.getTime() - first.getTime()) / 86400000;
  const cells = [...Array(startPad).fill(null), ...Array.from({ length: days }, (_, i) => new Date(Date.UTC(y, mo - 1, i + 1)))];
  const prev = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7), next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  const wd = locale === "ar" ? ["السبت", "الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"] : ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"];
  const today = new Date().toISOString().slice(0, 10);
  const color = { task: "bg-sky-50 text-sky-800", booking: "bg-sand-100 text-sand-600", trip: "bg-brand-50 text-brand-700" };
  return (
    <>
      <PageHeader title={t("calendar")} subtitle={new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory" : "en-GB", { month: "long", year: "numeric" }).format(first)}
        actions={<><LinkButton href={`/calendar?m=${prev}`} variant="secondary">‹</LinkButton><LinkButton href="/calendar" variant="secondary">{t("today")}</LinkButton><LinkButton href={`/calendar?m=${next}`} variant="secondary">›</LinkButton></>} />
      <div className="mb-3 flex gap-3 text-xs">
        <span className={cx("rounded px-2 py-0.5", color.task)}>{t("tasks")}</span><span className={cx("rounded px-2 py-0.5", color.booking)}>{t("bookings")}</span><span className={cx("rounded px-2 py-0.5", color.trip)}>{t("departures")}</span>
      </div>
      <Card pad={false}>
        <div className="grid grid-cols-7 border-b border-ink-100 text-center text-xs text-ink-500">{wd.map((d) => <div key={d} className="py-2">{d}</div>)}</div>
        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            const k = d?.toISOString().slice(0, 10);
            const evs = k ? byDay.get(k) ?? [] : [];
            return (
              <div key={i} className={cx("min-h-28 border-b border-e border-ink-100 p-1.5", !d && "bg-ink-50/50", k === today && "bg-sand-50")}>
                {d && <div className={cx("mb-1 text-xs num", k === today ? "font-bold text-brand-600" : "text-ink-500")}>{d.getUTCDate()}</div>}
                <div className="space-y-1">
                  {evs.slice(0, 4).map((ev, j) => <Link key={j} href={ev.href} className={cx("block truncate rounded px-1.5 py-0.5 text-[11px]", color[ev.kind])}>{ev.label}</Link>)}
                  {evs.length > 4 && <div className="text-[11px] text-ink-400">+{evs.length - 4}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </>
  );
}
