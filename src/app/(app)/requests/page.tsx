import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listRequests } from "@/server/crm";
import { STAGES, STAGE_SLA_DAYS, type Stage } from "@/lib/workflow";
import { Badge, Card, Flash, Input, LinkButton, PageHeader, Select, Table, Td, toneFor, btnClass, cx } from "@/components/ui";

export default async function RequestsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const c = await pageCtx("requests:read", sp);
  const { t, e, date, duration, allow, user } = c;
  const view = c.one("view") ?? "board";
  const stage = c.one("stage") as Stage | undefined;
  const status = c.one("status") ?? "OPEN";
  const q = c.one("q");
  const rows = await listRequests(user, { stage: view === "list" ? stage : undefined, status: status === "ALL" ? undefined : status, q, assigneeId: c.one("mine") ? user.id : undefined });
  const late = (r: (typeof rows)[number]["r"]) => Date.now() - r.stageEnteredAt.getTime() > STAGE_SLA_DAYS[r.stage] * 86_400_000;
  const qs = (o: Record<string, string>) => "?" + new URLSearchParams({ view, status, ...(q ? { q } : {}), ...o }).toString();
  return (
    <>
      <PageHeader title={t("requests")} actions={<>
        <div className="flex rounded-xl bg-ink-100 p-1 text-sm">
          <Link href={qs({ view: "board" })} className={cx("rounded-lg px-3 py-1", view === "board" && "bg-white shadow-sm")}>{t("kanban")}</Link>
          <Link href={qs({ view: "list" })} className={cx("rounded-lg px-3 py-1", view === "list" && "bg-white shadow-sm")}>{t("list")}</Link>
        </div>
        {allow("requests:write") && <LinkButton href="/requests/new">{t("newRequest")}</LinkButton>}
      </>} />
      <Flash {...c.flash} />
      <form className="mb-4 flex flex-wrap gap-2">
        <input type="hidden" name="view" value={view} />
        <Input name="q" defaultValue={q} placeholder={`${t("search")}…`} className="max-w-xs" />
        <Select name="status" defaultValue={status} options={[{ value: "OPEN", label: e("requestStatus", "OPEN") }, { value: "WON", label: e("requestStatus", "WON") }, { value: "LOST", label: e("requestStatus", "LOST") }, { value: "CLOSED", label: e("requestStatus", "CLOSED") }, { value: "ALL", label: t("all") }]} className="max-w-[10rem]" />
        {view === "list" && <Select name="stage" defaultValue={stage ?? ""} placeholder={t("all")} options={STAGES.map((s) => ({ value: s, label: e("stage", s) }))} className="max-w-[14rem]" />}
        <label className="flex items-center gap-1.5 text-sm text-ink-600"><input type="checkbox" name="mine" value="1" defaultChecked={!!c.one("mine")} />{t("myTasks").replace("مهامي", "طلباتي")}</label>
        <button className={btnClass("secondary")}>{t("filter")}</button>
      </form>
      {view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {STAGES.map((s, i) => {
            const items = rows.filter((x) => x.r.stage === s);
            return (
              <div key={s} className="w-72 shrink-0 rounded-2xl bg-ink-100/60 p-2">
                <div className="flex items-center justify-between px-2 py-1.5">
                  <div className="text-xs font-semibold text-ink-700"><span className="text-ink-400 num">{i + 1}. </span>{e("stage", s)}</div>
                  <span className="rounded-full bg-white px-2 text-xs num">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.map(({ r, customerName, assigneeName }) => (
                    <Link key={r.id} href={`/requests/${r.id}`} className="block rounded-xl border border-ink-100 bg-white p-3 shadow-sm hover:border-ink-300">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-400"><span className="num">{r.code}</span>{r.priority !== "NORMAL" && <Badge tone={toneFor(r.priority)}>{e("priority", r.priority)}</Badge>}</div>
                      <div className="mt-1 text-sm font-medium leading-snug text-ink-900">{r.title}</div>
                      <div className="mt-1 text-xs text-ink-500">{customerName}</div>
                      <div className="mt-2 flex items-center justify-between text-[11px]">
                        <span className="text-ink-500">{assigneeName ?? "—"}</span>
                        <span className={late(r) ? "font-semibold text-brand-600" : "text-ink-400"}>{duration(r.stageEnteredAt)}</span>
                      </div>
                      {r.departureDate && <div className="mt-1 text-[11px] text-ink-500">✈ {date(r.departureDate)}</div>}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card pad={false}>
          <Table head={[t("code"), t("title"), t("customer"), t("destination"), t("departureDate"), t("stage"), t("timeInStage"), t("assignee")]} empty={t("empty")}>
            {rows.map(({ r, customerName, assigneeName }) => (
              <tr key={r.id} className="hover:bg-ink-50">
                <Td className="num text-xs">{r.code}</Td>
                <Td><Link href={`/requests/${r.id}`} className="font-medium hover:underline">{r.title}</Link></Td>
                <Td>{customerName}</Td><Td>{r.destination ?? "—"}</Td><Td>{date(r.departureDate)}</Td>
                <Td><Badge tone="blue">{e("stage", r.stage)}</Badge></Td>
                <Td className={late(r) ? "font-semibold text-brand-600" : ""}>{duration(r.stageEnteredAt)}</Td>
                <Td>{assigneeName ?? "—"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
