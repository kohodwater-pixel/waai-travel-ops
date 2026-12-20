import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { getRequestForActor, stageContext } from "@/server/crm";
import { listTasks } from "@/server/tasks";
import { listOffers, compareOffers, listSuppliers } from "@/server/procurement";
import { AppError } from "@/server/context";
import { STAGES, STAGE_SLA_DAYS, SERVICES, transitionBlockers, type Stage } from "@/lib/workflow";
import { MISSING_LABELS } from "@/server/assistants/sales";
import { ActionForm, Badge, Card, Collapse, Empty, Field, Flash, Input, KV, LinkButton, PageHeader, Select, Table, Td, Textarea, toneFor, SubmitButton, btnClass, cx } from "@/components/ui";
import { DocumentList, UploadForm } from "@/components/documents";
import {
  addNoteAction, addOfferAction, bookingStatusAction, changeStageAction, clarifyDraftAction, closeRequestAction, createBookingAction,
  customerUpdateAction, draftInvoiceAction, draftQuoteFromOffersAction, offerGapsAction, taskStatusAction, tripFileAction, updateRequestAction, createTaskAction,
} from "@/app/actions";

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const c = await pageCtx("requests:read", await searchParams);
  const { t, e, date, dateTime, duration, money, allow, user, locale } = c;
  let r;
  try { r = await getRequestForActor(user, id); } catch (err) { if (err instanceof AppError) notFound(); throw err; }
  const back = `/requests/${id}`;
  const [customer, history, ctx, tasks, quotes, bookings, invoices, docs, notes, msgs, offers, comparison, suppliers, users, depts] = await Promise.all([
    db.query.customers.findFirst({ where: eq(schema.customers.id, r.customerId) }),
    db.select({ h: schema.stageHistory, userName: schema.users.name }).from(schema.stageHistory).leftJoin(schema.users, eq(schema.users.id, schema.stageHistory.userId)).where(eq(schema.stageHistory.requestId, id)).orderBy(asc(schema.stageHistory.enteredAt)),
    stageContext(id),
    listTasks(user, { requestId: id }),
    db.select().from(schema.quotes).where(eq(schema.quotes.requestId, id)).orderBy(desc(schema.quotes.version)),
    db.select({ b: schema.bookings, supplierName: schema.suppliers.name }).from(schema.bookings).leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.bookings.supplierId)).where(eq(schema.bookings.requestId, id)).orderBy(asc(schema.bookings.serviceDate)),
    db.select().from(schema.invoices).where(eq(schema.invoices.requestId, id)).orderBy(desc(schema.invoices.createdAt)),
    db.select().from(schema.documents).where(eq(schema.documents.requestId, id)).orderBy(desc(schema.documents.createdAt)),
    db.select({ n: schema.notes, userName: schema.users.name }).from(schema.notes).leftJoin(schema.users, eq(schema.users.id, schema.notes.userId)).where(eq(schema.notes.requestId, id)).orderBy(desc(schema.notes.createdAt)),
    db.select().from(schema.outboundMessages).where(eq(schema.outboundMessages.requestId, id)).orderBy(desc(schema.outboundMessages.createdAt)),
    allow("procurement:read") ? listOffers(user, { requestId: id }) : [],
    allow("procurement:read") ? compareOffers(user, id) : [],
    allow("procurement:read") ? listSuppliers(user) : [],
    db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true)).orderBy(asc(schema.users.name)),
    db.select().from(schema.departments).orderBy(asc(schema.departments.sortOrder)),
  ]);
  const idx = STAGES.indexOf(r.stage);
  const next = STAGES[idx + 1] as Stage | undefined;
  const blockers = next ? transitionBlockers(r.stage, next, ctx) : [];
  if (next === "QUOTE_REVIEW" && ctx.quotes === 0) blockers.push("NEEDS_QUOTE_DRAFT");
  const analysis = r.analysis as { completeness?: number; missing?: string[]; destinations?: string[]; services?: string[]; dates?: string[]; paxHint?: number | null; budgetHint?: number | null } | null;
  const lateStage = Date.now() - r.stageEnteredAt.getTime() > STAGE_SLA_DAYS[r.stage] * 86_400_000;
  const open = r.status === "OPEN";
  const accepted = quotes.find((q) => q.status === "ACCEPTED");

  return (
    <>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{r.title}<span className="text-sm font-normal text-ink-400 num">{r.code}</span><Badge tone={toneFor(r.status)}>{e("requestStatus", r.status)}</Badge></span>}
        subtitle={<><Link href={`/customers/${r.customerId}`} className="text-sky-700 hover:underline">{customer?.fullName}</Link>{r.destination && ` · ${r.destination}`}{r.departureDate && ` · ✈ ${date(r.departureDate)}`}</>}
        actions={allow("requests:stage") && (open
          ? <ActionForm action={closeRequestAction} hidden={{ id, back }} label={t("close")} variant="secondary">
              <Select name="status" options={["CLOSED", "WON", "LOST", "CANCELLED"].map((s) => ({ value: s, label: e("requestStatus", s) }))} className="w-32" />
              <Input name="reason" placeholder={t("reason")} className="w-40" />
            </ActionForm>
          : <ActionForm action={closeRequestAction} hidden={{ id, op: "reopen", back }} label={t("reopen")} variant="secondary" />)}
      />
      <Flash {...c.flash} />

      {/* Stage progress */}
      <Card className="mb-6">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {STAGES.map((s, i) => {
            const h = history.filter((x) => x.h.stage === s);
            const spent = h.reduce((sum, x) => sum + ((x.h.leftAt ?? new Date()).getTime() - x.h.enteredAt.getTime()), 0);
            const state = i < idx ? "done" : i === idx ? "current" : "todo";
            return (
              <li key={s} className={cx("rounded-xl border p-2.5", state === "current" ? (lateStage ? "border-brand-500 bg-brand-50" : "border-ink-900 bg-ink-900 text-white") : state === "done" ? "border-emerald-100 bg-emerald-50" : "border-ink-100")}>
                <div className={cx("text-[11px] num", state === "current" && !lateStage ? "text-ink-300" : "text-ink-400")}>{i + 1}</div>
                <div className="text-xs font-medium leading-tight">{e("stage", s)}</div>
                {h.length > 0 && <div className={cx("mt-1 text-[11px]", state === "current" && !lateStage ? "text-ink-300" : "text-ink-500")}>{duration(new Date(Date.now() - spent))}</div>}
              </li>
            );
          })}
        </ol>
        {open && allow("requests:stage") && (
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-ink-100 pt-4">
            {next && (
              <div className="min-w-0 flex-1">
                <div className="text-xs text-ink-500">{t("requiredToMove")} «{e("stage", next)}»</div>
                {blockers.length === 0 ? <div className="mt-1 text-sm text-emerald-700">✓ {locale === "ar" ? "جاهز للانتقال" : "Ready to move"}</div> :
                  <ul className="mt-1 flex flex-wrap gap-1.5">{blockers.map((b) => <li key={b}><Badge tone="amber">{e("blocker", b)}</Badge></li>)}</ul>}
              </div>
            )}
            <ActionForm action={changeStageAction} hidden={{ id, back }} label={t("moveTo")}>
              <Select name="to" defaultValue={next ?? ""} options={STAGES.filter((s) => s !== r.stage).map((s) => ({ value: s, label: e("stage", s) }))} className="w-56" />
              <Input name="note" placeholder={t("stageNote")} className="w-48" />
            </ActionForm>
          </div>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {/* Tasks */}
          <Card title={`${t("tasks")} (${tasks.length})`} pad={false}>
            <Table head={[t("title"), t("department"), t("assignee"), t("dueAt"), t("status"), ""]} empty={t("empty")}>
              {tasks.map(({ t: task, assigneeName, deptNameAr, deptNameEn }) => (
                <tr key={task.id}>
                  <Td className="max-w-xs"><div className="truncate">{task.title}</div></Td>
                  <Td className="text-xs">{locale === "ar" ? deptNameAr : deptNameEn}</Td>
                  <Td className="text-xs">{assigneeName ?? "—"}</Td>
                  <Td className={cx("text-xs", task.dueAt && task.dueAt < new Date() && !["DONE", "CANCELLED"].includes(task.status) && "font-semibold text-brand-600")}>{dateTime(task.dueAt)}</Td>
                  <Td><Badge tone={toneFor(task.status)}>{e("taskStatus", task.status)}</Badge></Td>
                  <Td>{!["DONE", "CANCELLED"].includes(task.status) && <ActionForm action={taskStatusAction} hidden={{ id: task.id, status: "DONE", back }} label={t("complete")} variant="ghost" size="sm" />}</Td>
                </tr>
              ))}
            </Table>
            {allow("tasks:write") && (
              <form action={createTaskAction} className="grid gap-2 border-t border-ink-100 p-4 sm:grid-cols-5">
                <input type="hidden" name="requestId" value={id} /><input type="hidden" name="back" value={back} />
                <Input name="title" required placeholder={t("newTask")} className="sm:col-span-2" />
                <Select name="assigneeId" options={users.map((u) => ({ value: u.id, label: u.name }))} placeholder={`${t("assignee")} —`} />
                <Input name="dueAt" type="datetime-local" />
                <SubmitButton className={btnClass("secondary")}>{t("add")}</SubmitButton>
                <Select name="departmentId" options={depts.map((d) => ({ value: d.id, label: locale === "ar" ? d.nameAr : d.nameEn }))} placeholder={`${t("department")} —`} className="sm:col-span-2" />
              </form>
            )}
          </Card>

          {/* Quotes */}
          <Card title={`${t("quotes")} (${quotes.length})`} actions={allow("quotes:write") && <LinkButton href={`/quotes/new?requestId=${id}`} size="sm">{t("newQuote")}</LinkButton>} pad={false}>
            <Table head={[t("code"), t("title"), t("total"), t("profit"), t("validUntil"), t("status")]} empty={t("empty")}>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <Td className="num text-xs">{q.code} v{q.version}</Td>
                  <Td><Link href={`/quotes/${q.id}`} className="font-medium hover:underline">{q.title}</Link></Td>
                  <Td className="num">{money(q.total, q.currency)}</Td>
                  <Td className="num text-emerald-700">{money(Number(q.subtotal) - Number(q.discount) - Number(q.costTotal), q.currency)}</Td>
                  <Td>{date(q.validUntil)}</Td><Td><Badge tone={toneFor(q.status)}>{e("quoteStatus", q.status)}</Badge></Td>
                </tr>
              ))}
            </Table>
          </Card>

          {/* Supplier offers (procurement) */}
          {allow("procurement:read") && (
            <Collapse label={`${t("offers")} (${offers.length})`} open={r.stage === "QUOTE_REQUESTED"}>
              {comparison.length === 0 ? <Empty>{t("empty")}</Empty> : (
                <form action={draftQuoteFromOffersAction} className="space-y-4">
                  <input type="hidden" name="requestId" value={id} /><input type="hidden" name="back" value={back} />
                  {comparison.map((g) => (
                    <div key={g.type}>
                      <div className="mb-1 text-xs font-semibold text-ink-600">{e("bookingType", g.type)}</div>
                      <div className="space-y-1.5">
                        {g.items.map((it) => (
                          <label key={it.offer.id} className={cx("flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2 text-sm", it.expired ? "border-ink-100 opacity-50" : it.offer.id === g.best ? "border-emerald-200 bg-emerald-50/50" : "border-ink-100")}>
                            <input type="checkbox" name="offerIds" value={it.offer.id} disabled={it.expired} defaultChecked={it.offer.id === g.best} />
                            <span className="font-medium">{it.supplierName}</span><span className="min-w-0 flex-1 truncate text-ink-600">{it.offer.title}</span>
                            <span className="num font-semibold">{money(it.offer.price, it.offer.currency)}</span>
                            {it.diffFromCheapestCents ? <span className="text-xs text-ink-400 num">+{money(it.diffFromCheapestCents / 100, it.offer.currency)}</span> : null}
                            {it.offer.id === g.best && <Badge tone="green">{t("best")}</Badge>}
                            {it.expired ? <Badge tone="red">{t("expired")}</Badge> : it.hoursLeft != null && <span className={cx("text-xs", it.hoursLeft < 48 ? "text-brand-600" : "text-ink-400")}>{it.hoursLeft} {t("hoursLeft")}</span>}
                            {it.dateFit === false && <Badge tone="amber">{locale === "ar" ? "التاريخ لا يطابق" : "Date mismatch"}</Badge>}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                  {allow("quotes:write") && (
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label={t("margin")}><Input name="margin" type="number" step="0.5" defaultValue={10} className="w-24" /></Field>
                      <SubmitButton className={btnClass("primary")}>{t("draftQuoteFromOffers")}</SubmitButton>
                    </div>
                  )}
                </form>
              )}
              {allow("procurement:write") && (
                <div className="mt-5 border-t border-ink-100 pt-4">
                  <form action={addOfferAction} className="grid gap-2 sm:grid-cols-4">
                    <input type="hidden" name="requestId" value={id} /><input type="hidden" name="back" value={back} />
                    <Select name="supplierId" required options={suppliers.map((s) => ({ value: s.id, label: s.name }))} placeholder={`${t("supplier")} *`} />
                    <Select name="type" options={SERVICES.map((s) => ({ value: s, label: e("bookingType", s) }))} />
                    <Input name="title" required placeholder={t("title")} className="sm:col-span-2" />
                    <Input name="price" type="number" step="0.01" required placeholder={t("cost")} />
                    <Input name="serviceDate" type="date" title={t("serviceDate")} />
                    <Input name="validUntil" type="datetime-local" title={t("validUntil")} />
                    <SubmitButton className={btnClass("secondary")}>{t("newOffer")}</SubmitButton>
                  </form>
                  <ActionForm action={offerGapsAction} hidden={{ requestId: id, back }} label={t("collectOffers")} variant="ghost" size="sm" className="mt-3" />
                </div>
              )}
            </Collapse>
          )}

          {/* Bookings */}
          <Card title={`${t("bookings")} (${bookings.length})`} actions={allow("bookings:write") && accepted && bookings.length === 0 && <ActionForm action={tripFileAction} hidden={{ requestId: id, back }} label={t("tripFile")} size="sm" />} pad={false}>
            <Table head={[t("code"), t("type"), t("title"), t("supplier"), t("serviceDate"), t("reference"), t("status"), ""]} empty={t("empty")}>
              {bookings.map(({ b, supplierName }) => (
                <tr key={b.id}>
                  <Td className="num text-xs"><Link className="text-brand-700 underline" href={`/bookings/${b.id}`}>{b.code}</Link></Td><Td>{e("bookingType", b.type)}</Td><Td className="max-w-[14rem] truncate">{b.title}</Td>
                  <Td className="text-xs">{supplierName ?? "—"}</Td><Td className="text-xs">{date(b.serviceDate)}</Td><Td className="num text-xs">{b.reference ?? "—"}</Td>
                  <Td><Badge tone={toneFor(b.status)}>{e("bookingStatus", b.status)}</Badge></Td>
                  <Td>{allow("bookings:write") && b.status !== "CANCELLED" && (
                    <ActionForm action={bookingStatusAction} hidden={{ id: b.id, back }} label={t("save")} variant="ghost" size="sm">
                      <Select name="status" defaultValue={b.status} options={["PENDING", "ON_HOLD", "CONFIRMED", "TICKETED", "CANCELLED"].map((s) => ({ value: s, label: e("bookingStatus", s) }))} className="w-32 py-1 text-xs" />
                      <Input name="reference" defaultValue={b.reference ?? ""} placeholder="PNR" className="w-24 py-1 text-xs" dir="ltr" />
                    </ActionForm>
                  )}</Td>
                </tr>
              ))}
            </Table>
            {allow("bookings:write") && (
              <details className="border-t border-ink-100">
                <summary className="px-5 py-3 text-sm text-ink-600">＋ {t("newBooking")}</summary>
                <form action={createBookingAction} className="grid gap-2 px-5 pb-5 sm:grid-cols-4">
                  <input type="hidden" name="requestId" value={id} /><input type="hidden" name="back" value={back} />
                  <Select name="type" options={SERVICES.map((s) => ({ value: s, label: e("bookingType", s) }))} />
                  <Input name="title" required placeholder={t("title")} className="sm:col-span-2" />
                  <Select name="supplierId" options={suppliers.map((s) => ({ value: s.id, label: s.name }))} placeholder={`${t("supplier")} —`} />
                  <Field label={t("serviceDate")}><Input name="serviceDate" type="datetime-local" /></Field>
                  <Field label={t("serviceEndDate")}><Input name="serviceEndDate" type="datetime-local" /></Field>
                  <Field label={t("optionDeadline")}><Input name="optionDeadline" type="datetime-local" /></Field>
                  <Field label={t("pax")}><Input name="pax" type="number" min={1} defaultValue={r.adults + r.children || 1} /></Field>
                  <Field label={t("cost")}><Input name="cost" type="number" step="0.01" defaultValue={0} /></Field>
                  <Field label={t("sellPrice")}><Input name="sellPrice" type="number" step="0.01" defaultValue={0} /></Field>
                  <Field label={t("reference")}><Input name="reference" dir="ltr" /></Field>
                  <div className="flex items-end"><SubmitButton className={btnClass("secondary")}>{t("create")}</SubmitButton></div>
                </form>
              </details>
            )}
          </Card>

          {/* Documents */}
          <Card title={`${t("documents")} (${docs.length})`}>
            <DocumentList docs={docs} t={t} e={e} date={date} back={back} canPublish={allow("documents:publish")} />
            {allow("documents:write") && <div className="mt-4 border-t border-ink-100 pt-4"><UploadForm t={t} e={e} requestId={id} bookings={bookings.map(({ b }) => ({ id: b.id, code: b.code, title: b.title }))} back={back} /></div>}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title={t("analysis")}>
            {analysis ? (
              <div className="space-y-3 text-sm">
                <div>
                  <div className="mb-1 flex justify-between text-xs text-ink-500"><span>{t("completeness")}</span><span className="num">{analysis.completeness ?? 0}%</span></div>
                  <div className="h-2 rounded-full bg-ink-100"><div className="h-2 rounded-full bg-emerald-500" style={{ width: `${analysis.completeness ?? 0}%` }} /></div>
                </div>
                {!!analysis.missing?.length && <div><div className="text-xs text-ink-500">{t("missing")}</div><div className="mt-1 flex flex-wrap gap-1">{analysis.missing.map((m) => <Badge key={m} tone="amber">{MISSING_LABELS[m]?.[locale] ?? m}</Badge>)}</div></div>}
                {!!analysis.services?.length && <div className="flex flex-wrap gap-1">{analysis.services.map((s) => <Badge key={s} tone="blue">{e("bookingType", s)}</Badge>)}</div>}
                {!!analysis.missing?.length && allow("messages:write") && <ActionForm action={clarifyDraftAction} hidden={{ id, back }} label={t("clarify")} variant="secondary" size="sm" />}
              </div>
            ) : <Empty>{t("empty")}</Empty>}
          </Card>

          <Card title={t("finance")}>
            {invoices.length === 0 ? <Empty>{t("empty")}</Empty> : (
              <ul className="space-y-2">{invoices.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
                  {allow("finance:read") ? <Link href={`/finance/invoices/${i.id}`} className="num hover:underline">{i.number}</Link> : <span className="num">{i.number}</span>}
                  <span className="num">{money(i.amountPaid, i.currency)} / {money(i.total, i.currency)}</span>
                  <Badge tone={toneFor(i.status)}>{e("invoiceStatus", i.status)}</Badge>
                </li>
              ))}</ul>
            )}
            {allow("invoices:write") && accepted && !invoices.some((i) => i.quoteId === accepted.id && i.status !== "VOID") && <ActionForm action={draftInvoiceAction} hidden={{ requestId: id, back }} label={t("draftInvoice")} size="sm" className="mt-3" />}
          </Card>

          <Card title={t("messages")} actions={allow("messages:write") && <ActionForm action={customerUpdateAction} hidden={{ requestId: id, back }} label={t("draftUpdate")} variant="secondary" size="sm" />}>
            {msgs.length === 0 ? <Empty>{t("empty")}</Empty> : (
              <ul className="space-y-2">{msgs.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
                  <Link href={`/messages/${m.id}`} className="truncate hover:underline">{m.subject ?? e("purpose", m.purpose)}</Link>
                  <Badge tone={toneFor(m.status)}>{e("messageStatus", m.status)}</Badge>
                </li>
              ))}</ul>
            )}
          </Card>

          <Card title={t("overview")}>
            <KV items={[
              [t("adults"), r.adults], [t("children"), r.children], [t("departureDate"), date(r.departureDate)], [t("returnDate"), date(r.returnDate)],
              [t("budget"), r.budget ? money(r.budget, r.currency) : "—"], [t("assignee"), users.find((u) => u.id === r.assigneeId)?.name ?? "—"],
            ]} />
            {r.description && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm text-ink-700">{r.description}</p>}
            {allow("requests:write") && (
              <details className="mt-4">
                <summary className="text-sm text-sky-700">{t("edit")}</summary>
                <form action={updateRequestAction} className="mt-3 grid gap-2">
                  <input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
                  <Input name="title" defaultValue={r.title} />
                  <Textarea name="description" defaultValue={r.description ?? ""} />
                  <Input name="destination" defaultValue={r.destination ?? ""} placeholder={t("destination")} />
                  <div className="grid grid-cols-2 gap-2"><Input name="departureDate" type="date" defaultValue={r.departureDate ?? ""} /><Input name="returnDate" type="date" defaultValue={r.returnDate ?? ""} /></div>
                  <div className="grid grid-cols-3 gap-2"><Input name="adults" type="number" defaultValue={r.adults} /><Input name="children" type="number" defaultValue={r.children} /><Input name="infants" type="number" defaultValue={r.infants} /></div>
                  <div className="grid grid-cols-2 gap-2"><Input name="budget" type="number" step="0.01" defaultValue={r.budget ?? ""} /><Select name="currency" defaultValue={r.currency} options={["SAR", "EUR", "USD"].map((x) => ({ value: x, label: x }))} /></div>
                  <Select name="priority" defaultValue={r.priority} options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: e("priority", p) }))} />
                  <Select name="assigneeId" defaultValue={r.assigneeId ?? ""} options={users.map((u) => ({ value: u.id, label: u.name }))} />
                  <div className="flex flex-wrap gap-2">{SERVICES.map((s) => <label key={s} className="flex items-center gap-1 text-xs"><input type="checkbox" name="services" value={s} defaultChecked={r.services.includes(s)} />{e("bookingType", s)}</label>)}</div>
                  <SubmitButton className={btnClass("secondary")}>{t("save")}</SubmitButton>
                </form>
              </details>
            )}
          </Card>

          <Card title={t("notes")}>
            <form action={addNoteAction} className="mb-3 space-y-2">
              <input type="hidden" name="requestId" value={id} /><input type="hidden" name="back" value={back} />
              <Textarea name="body" required rows={2} placeholder={t("addNote")} />
              <SubmitButton className={btnClass("secondary", "sm")}>{t("add")}</SubmitButton>
            </form>
            <ul className="space-y-2">{notes.map(({ n, userName }) => <li key={n.id} className="rounded-xl bg-sand-50 p-2.5 text-sm"><p className="whitespace-pre-wrap">{n.body}</p><div className="text-xs text-ink-500">{userName} · {dateTime(n.createdAt)}</div></li>)}</ul>
          </Card>

          <Card title={t("stageHistory")}>
            <ol className="space-y-2 text-sm">
              {history.map(({ h, userName }) => (
                <li key={h.id} className="flex justify-between gap-2">
                  <span>{e("stage", h.stage)}{h.note && <span className="text-xs text-ink-500"> — {h.note}</span>}<div className="text-xs text-ink-400">{userName} · {dateTime(h.enteredAt)}</div></span>
                  <span className="whitespace-nowrap text-xs text-ink-500">{duration(h.enteredAt, h.leftAt)}</span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
