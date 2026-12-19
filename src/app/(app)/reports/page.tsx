import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { dashboardKpis, departmentPerformance, employeePerformance, monthlySeries, stageDurations } from "@/server/management";
import { STAGES } from "@/lib/workflow";
import { Card, Field, Input, PageHeader, Select, Stat, Table, Td, btnClass } from "@/components/ui";
import { MonthlyChart, StageChart } from "@/components/charts";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("reports:view", await searchParams);
  const { t, e, money, user, locale } = c;
  const f = { from: c.one("from") || undefined, to: c.one("to") || undefined, userId: c.one("userId") || undefined, departmentId: c.one("departmentId") || undefined };
  const [k, monthly, emp, dep, stages, users, depts] = await Promise.all([
    dashboardKpis(user, f), monthlySeries(user, f), employeePerformance(user, f), departmentPerformance(user, f), stageDurations(user),
    db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true)).orderBy(asc(schema.users.name)),
    db.select().from(schema.departments).orderBy(asc(schema.departments.sortOrder)),
  ]);
  return (
    <>
      <PageHeader title={t("reports")} />
      <Card className="mb-6">
        <form className="grid gap-3 sm:grid-cols-5">
          <Field label={t("from")}><Input type="date" name="from" defaultValue={f.from} /></Field>
          <Field label={t("to")}><Input type="date" name="to" defaultValue={f.to} /></Field>
          <Field label={t("employee")}><Select name="userId" defaultValue={f.userId ?? ""} placeholder={t("all")} options={users.map((u) => ({ value: u.id, label: u.name }))} /></Field>
          <Field label={t("department")}><Select name="departmentId" defaultValue={f.departmentId ?? ""} placeholder={t("all")} options={depts.map((d) => ({ value: d.id, label: locale === "ar" ? d.nameAr : d.nameEn }))} /></Field>
          <div className="flex items-end"><button className={btnClass("primary")}>{t("filter")}</button></div>
        </form>
        <p className="mt-2 text-xs text-ink-400">{locale === "ar" ? "بدون تحديد: آخر 30 يوماً." : "Default: last 30 days."}</p>
      </Card>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label={t("totalCustomers")} value={k.totalCustomers} />
        <Stat label={t("newCustomers")} value={k.newCustomers} />
        <Stat label={t("incomingRequests")} value={k.incomingRequests} />
        <Stat label={t("quotesSent")} value={k.quotesSent} />
        <Stat label={t("bookingsConfirmed")} value={k.bookingsConfirmed} tone="green" />
        <Stat label={t("bookingsInProgress")} value={k.bookingsInProgress} tone="amber" />
        <Stat label={t("collected")} value={money(k.collected)} tone="green" />
        <Stat label={t("receivable")} value={money(k.receivable)} tone="brand" />
        <Stat label={t("revenue")} value={money(k.revenue)} />
        <Stat label={t("profit")} value={money(k.profit)} tone={k.profit >= 0 ? "green" : "brand"} hint={`${t("cost")}: ${money(k.cost)}`} />
        <Stat label={t("overdueTasks")} value={k.overdueTasks} tone={k.overdueTasks ? "brand" : "ink"} />
        <Stat label={t("pendingApprovals")} value={k.pendingApprovals} tone="amber" />
      </div>
      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Card title={t("monthly")}><MonthlyChart data={monthly} rtl={locale === "ar"} labels={{ requests: t("requests"), collected: t("collected"), invoiced: t("invoiced") }} /></Card>
        <Card title={locale === "ar" ? "متوسط الأيام في كل مرحلة" : "Average days per stage"}>
          <StageChart rtl={locale === "ar"} data={STAGES.map((s) => ({ label: e("stage", s), n: stages.find((x) => x.stage === s)?.n ?? 0, avg: Number(stages.find((x) => x.stage === s)?.avg_days ?? 0) }))} />
        </Card>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title={t("departmentPerformance")} pad={false}>
          <Table head={[t("department"), t("done"), t("openCount"), t("late"), t("onTime")]}>
            {dep.map((d) => <tr key={d.id}><Td>{locale === "ar" ? d.name_ar : d.name_en}</Td><Td className="num">{d.done}</Td><Td className="num">{d.open}</Td><Td className={`num ${d.late ? "text-brand-600" : ""}`}>{d.late}</Td><Td className="num">{d.on_time_pct ?? "—"}</Td></tr>)}
          </Table>
        </Card>
        <Card title={t("employeePerformance")} pad={false}>
          <Table head={[t("employee"), t("done"), t("openCount"), t("late"), t("requests"), t("won"), t("avgHours")]}>
            {emp.map((u) => <tr key={u.id}><Td>{u.name}<div className="text-xs text-ink-400">{u.dept}</div></Td><Td className="num">{u.done}</Td><Td className="num">{u.open}</Td><Td className={`num ${u.late ? "text-brand-600" : ""}`}>{u.late}</Td><Td className="num">{u.requests}</Td><Td className="num">{u.won}</Td><Td className="num">{u.avg_hours ?? "—"}</Td></tr>)}
          </Table>
        </Card>
      </div>
    </>
  );
}
