import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { listTasks } from "@/server/tasks";
import { dashboardKpis, requestsByStage } from "@/server/management";
import { pendingApprovals } from "@/server/admin";
import { STAGES } from "@/lib/workflow";
import { Badge, Card, Empty, Flash, LinkButton, PageHeader, Stat, toneFor } from "@/components/ui";
import { taskStatusAction } from "@/app/actions";
import { ActionForm } from "@/components/ui";

export default async function Home({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx(undefined, await searchParams);
  const { t, e, user, allow, money, dateTime } = c;
  const [myTasks, notes, approvals, kpis, stages] = await Promise.all([
    listTasks(user, { mine: true, status: ["TODO", "IN_PROGRESS", "BLOCKED"] }),
    db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id)).orderBy(desc(schema.notifications.createdAt)).limit(8),
    pendingApprovals(user),
    allow("reports:view") ? dashboardKpis(user) : null,
    allow("reports:view") ? requestsByStage(user) : null,
  ]);
  const now = Date.now();
  const greeting = c.locale === "ar" ? `أهلاً ${user.name}` : `Welcome, ${user.name}`;
  return (
    <>
      <PageHeader title={greeting} subtitle={new Intl.DateTimeFormat(c.locale === "ar" ? "ar-SA-u-ca-gregory" : "en-GB", { dateStyle: "full", timeZone: "Asia/Riyadh" }).format(new Date())}
        actions={<>
          {allow("customers:write") && <LinkButton href="/customers/new" variant="secondary">{t("newCustomer")}</LinkButton>}
          {allow("requests:write") && <LinkButton href="/requests/new">{t("newRequest")}</LinkButton>}
        </>} />
      <Flash {...c.flash} />
      {kpis && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
          <Stat label={t("totalCustomers")} value={kpis.totalCustomers} href="/customers" />
          <Stat label={t("incomingRequests")} value={kpis.incomingRequests} hint="30d" href="/requests" />
          <Stat label={t("bookingsInProgress")} value={kpis.bookingsInProgress} tone="amber" href="/bookings" />
          <Stat label={t("collected")} value={money(kpis.collected)} hint="30d" tone="green" href="/finance" />
          <Stat label={t("receivable")} value={money(kpis.receivable)} tone="brand" href="/finance?tab=receivables" />
          <Stat label={t("overdueTasks")} value={kpis.overdueTasks} tone={kpis.overdueTasks ? "brand" : "ink"} href="/tasks?overdue=1" />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title={`${t("myTasks")} (${myTasks.length})`} actions={<LinkButton href="/tasks" variant="ghost" size="sm">{t("view")}</LinkButton>} pad={false}>
            {myTasks.length === 0 ? <div className="p-5"><Empty>{t("empty")}</Empty></div> : (
              <ul className="divide-y divide-ink-100">
                {myTasks.slice(0, 12).map(({ t: task, customerName, requestCode }) => {
                  const late = task.dueAt && task.dueAt.getTime() < now;
                  return (
                    <li key={task.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-ink-800">{task.title}</div>
                        <div className="mt-0.5 flex flex-wrap gap-2 text-xs text-ink-500">
                          {customerName && <span>{customerName}</span>}
                          {requestCode && task.requestId && <Link href={`/requests/${task.requestId}`} className="text-sky-700 hover:underline">{requestCode}</Link>}
                          <span className={late ? "font-medium text-brand-600" : ""}>{dateTime(task.dueAt)}</span>
                        </div>
                      </div>
                      <Badge tone={toneFor(task.priority)}>{e("priority", task.priority)}</Badge>
                      <ActionForm action={taskStatusAction} hidden={{ id: task.id, status: task.status === "TODO" ? "IN_PROGRESS" : "DONE" }}
                        label={task.status === "TODO" ? t("start") : t("complete")} variant="secondary" size="sm" />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          {stages && (
            <Card title={t("byStage")}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {STAGES.map((s, i) => {
                  const n = stages.find((x) => x.stage === s)?.n ?? 0;
                  return (
                    <Link key={s} href={`/requests?stage=${s}`} className="rounded-xl border border-ink-100 p-3 hover:border-ink-300">
                      <div className="text-[11px] text-ink-400 num">{i + 1}</div>
                      <div className="mt-0.5 h-8 text-xs leading-tight text-ink-600">{e("stage", s)}</div>
                      <div className="mt-1 text-xl font-semibold num">{n}</div>
                    </Link>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          {approvals.length > 0 && (
            <Card title={`${t("pendingApprovals")} (${approvals.length})`} actions={<LinkButton href="/approvals" variant="ghost" size="sm">{t("open")}</LinkButton>} pad={false}>
              <ul className="divide-y divide-ink-100">
                {approvals.slice(0, 6).map(({ a, requester }) => (
                  <li key={a.id} className="px-5 py-3 text-sm">
                    <div className="flex items-center gap-2"><Badge tone="amber">{e("approvalEntity", a.entityType)}</Badge><span className="truncate">{a.title}</span></div>
                    <div className="mt-0.5 text-xs text-ink-500">{requester} · {dateTime(a.createdAt)}</div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title={t("myNotifications")} actions={<LinkButton href="/notifications" variant="ghost" size="sm">{t("view")}</LinkButton>} pad={false}>
            {notes.length === 0 ? <div className="p-5"><Empty>{t("empty")}</Empty></div> : (
              <ul className="divide-y divide-ink-100">
                {notes.map((n) => (
                  <li key={n.id} className="px-5 py-3">
                    <Link href={n.link ?? "/notifications"} className="block">
                      <div className="flex items-start gap-2">
                        {!n.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />}
                        <span className={`text-sm ${n.readAt ? "text-ink-600" : "font-medium text-ink-900"}`}>{n.title}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-ink-400">{dateTime(n.createdAt)}</div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
