import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { customerProfile } from "@/server/crm";
import { AppError } from "@/server/context";
import { ForbiddenError } from "@/lib/rbac";
import { ActionForm, Badge, Card, Empty, Flash, Input, KV, LinkButton, PageHeader, Select, Stat, Table, Tabs, Td, Textarea, toneFor, SubmitButton, btnClass } from "@/components/ui";
import { CustomerForm } from "@/components/customer-form";
import { DocumentList, UploadForm } from "@/components/documents";
import { addNoteAction, addTravelerAction, logInteractionAction, portalAction, removeTravelerAction, updateCustomerAction } from "@/app/actions";

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const c = await pageCtx("customers:read", sp);
  const { t, e, date, dateTime, money, allow, locale } = c;
  let p;
  try { p = await customerProfile(c.user, id); } catch (err) { if (err instanceof AppError || err instanceof ForbiddenError) notFound(); throw err; }
  const tab = c.one("tab") ?? "overview";
  const base = `/customers/${id}`;
  const back = `${base}?tab=${tab}`;
  const cu = p.customer;
  const users = await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true)).orderBy(asc(schema.users.name));
  const appUrl = process.env.APP_URL ?? "";
  const tabs = [
    { key: "overview", label: t("overview") }, { key: "requests", label: t("requests"), count: p.requests.length },
    { key: "quotes", label: t("quotes"), count: p.quotes.length }, { key: "bookings", label: t("bookings"), count: p.bookings.length },
    { key: "finance", label: t("finance"), count: p.invoices.length }, { key: "documents", label: t("documents"), count: p.documents.length },
    { key: "comms", label: t("communications"), count: p.interactions.length }, { key: "notes", label: t("notes"), count: p.notes.length },
    { key: "tasks", label: t("tasks"), count: p.tasks.length }, { key: "history", label: t("history") },
  ].map((x) => ({ ...x, href: `${base}?tab=${x.key}` }));

  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3">{cu.fullName}<span className="text-sm font-normal text-ink-400 num">{cu.code}</span></span>}
        subtitle={[cu.phone, cu.email, cu.city].filter(Boolean).join(" · ")}
        actions={<>{allow("requests:write") && <LinkButton href={`/requests/new?customerId=${id}`}>{t("newRequest")}</LinkButton>}</>} />
      <Flash {...c.flash} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t("invoiced")} value={money(p.balance.invoicedCents / 100)} />
        <Stat label={t("paid")} value={money(p.balance.paidCents / 100)} tone="green" />
        <Stat label={t("due")} value={money(p.balance.dueCents / 100)} tone={p.balance.dueCents > 0 ? "brand" : "ink"} />
        <Stat label={t("unallocated")} value={money(p.balance.unallocatedCents / 100)} tone="sand" />
      </div>
      <Tabs tabs={tabs} active={tab} />

      {tab === "overview" && (
        <div className="grid gap-6 xl:grid-cols-3">
          <div className="space-y-6 xl:col-span-2">
            <Card title={t("profile")}>
              {allow("customers:write") ? <CustomerForm action={updateCustomerAction} t={t} customer={cu} users={users} locale={locale} /> :
                <KV items={[[t("phone"), cu.phone], [t("email"), cu.email], [t("nationality"), cu.nationality], [t("passport"), cu.passportNumber], [t("owner"), cu.owner?.name]]} />}
            </Card>
            <Card title={`${t("travelers")} (${cu.travelers.length})`}>
              <Table head={[t("name"), t("passport"), t("passportExpiry"), t("nationality"), ""]} empty={t("empty")}>
                {cu.travelers.map((tr) => (
                  <tr key={tr.id}>
                    <Td>{tr.fullName}</Td><Td className="num">{tr.passportNumber ?? "—"}</Td>
                    <Td>{tr.passportExpiry ? <span className={new Date(tr.passportExpiry).getTime() < Date.now() + 180 * 86400000 ? "text-brand-600" : ""}>{date(tr.passportExpiry)}</span> : "—"}</Td>
                    <Td>{tr.nationality ?? "—"}</Td>
                    <Td>{allow("customers:write") && <ActionForm action={removeTravelerAction} hidden={{ id: tr.id, back }} label={t("delete")} variant="ghost" size="sm" confirm="?" />}</Td>
                  </tr>
                ))}
              </Table>
              {allow("customers:write") && (
                <form action={addTravelerAction} className="mt-4 grid gap-2 sm:grid-cols-5">
                  <input type="hidden" name="customerId" value={id} /><input type="hidden" name="back" value={back} />
                  <Input name="fullName" placeholder={t("name")} required className="sm:col-span-2" />
                  <Input name="passportNumber" placeholder={t("passport")} dir="ltr" />
                  <Input name="passportExpiry" type="date" />
                  <SubmitButton className={btnClass("secondary")}>{t("add")}</SubmitButton>
                </form>
              )}
            </Card>
          </div>
          <div className="space-y-6">
            <Card title={t("customerPortal")}>
              {cu.portalEnabled && cu.portalToken ? (
                <div className="space-y-3">
                  <Badge tone="green">{t("enabled")}</Badge>
                  <Input readOnly value={`${appUrl}/portal/${cu.portalToken}`} dir="ltr" className="text-xs" />
                  <div className="flex gap-2">
                    <ActionForm action={portalAction} hidden={{ customerId: id, op: "rotate", back }} label={t("rotate")} variant="secondary" size="sm" />
                    <ActionForm action={portalAction} hidden={{ customerId: id, op: "disable", back }} label={t("portalDisable")} variant="danger" size="sm" />
                  </div>
                  <p className="text-xs text-ink-500">{locale === "ar" ? "يرى العميل حجوزاته وفواتيره والمستندات المعتمدة فقط." : "The customer sees bookings, invoices and approved documents only."}</p>
                </div>
              ) : allow("customers:write") ? <ActionForm action={portalAction} hidden={{ customerId: id, op: "enable", back }} label={t("portalEnable")} /> : <span className="text-sm text-ink-400">—</span>}
            </Card>
            <Card title={t("logInteraction")}>
              <form action={logInteractionAction} className="space-y-3">
                <input type="hidden" name="customerId" value={id} /><input type="hidden" name="back" value={`${base}?tab=comms`} />
                <div className="grid grid-cols-2 gap-2">
                  <Select name="type" options={Object.keys({ CALL: 1, WHATSAPP: 1, EMAIL: 1, MEETING: 1, SMS: 1 }).map((k) => ({ value: k, label: e("interaction", k) }))} />
                  <Select name="direction" options={[{ value: "OUT", label: t("outbound") }, { value: "IN", label: t("inbound") }]} />
                </div>
                <Select name="requestId" options={p.requests.map((r) => ({ value: r.id, label: `${r.code} ${r.title}` }))} placeholder={`${t("request")} —`} />
                <Input name="subject" placeholder={t("subject")} />
                <Textarea name="body" required placeholder={t("body")} />
                <SubmitButton className={btnClass("secondary")}>{t("save")}</SubmitButton>
              </form>
            </Card>
          </div>
        </div>
      )}

      {tab === "requests" && (
        <Card pad={false}>
          <Table head={[t("code"), t("title"), t("destination"), t("departureDate"), t("stage"), t("status")]} empty={t("empty")}>
            {p.requests.map((r) => (
              <tr key={r.id} className="hover:bg-ink-50">
                <Td className="num text-xs">{r.code}</Td>
                <Td><Link className="font-medium hover:underline" href={`/requests/${r.id}`}>{r.title}</Link></Td>
                <Td>{r.destination ?? "—"}</Td><Td>{date(r.departureDate)}</Td>
                <Td><Badge tone="blue">{e("stage", r.stage)}</Badge></Td><Td><Badge tone={toneFor(r.status)}>{e("requestStatus", r.status)}</Badge></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "quotes" && (
        <Card pad={false}>
          <Table head={[t("code"), t("title"), t("total"), t("validUntil"), t("status")]} empty={t("empty")}>
            {p.quotes.map((q) => (
              <tr key={q.id}><Td className="num text-xs">{q.code} v{q.version}</Td><Td><Link className="hover:underline" href={`/quotes/${q.id}`}>{q.title}</Link></Td>
                <Td className="num">{money(q.total, q.currency)}</Td><Td>{date(q.validUntil)}</Td><Td><Badge tone={toneFor(q.status)}>{e("quoteStatus", q.status)}</Badge></Td></tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "bookings" && (
        <Card pad={false}>
          <Table head={[t("code"), t("type"), t("title"), t("reference"), t("serviceDate"), t("status")]} empty={t("empty")}>
            {p.bookings.map((b) => (
              <tr key={b.id}><Td className="num text-xs">{b.code}</Td><Td>{e("bookingType", b.type)}</Td><Td>{b.title}</Td><Td className="num">{b.reference ?? "—"}</Td>
                <Td>{date(b.serviceDate)}</Td><Td><Badge tone={toneFor(b.status)}>{e("bookingStatus", b.status)}</Badge></Td></tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "finance" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title={t("invoices")} pad={false}>
            <Table head={[t("code"), t("total"), t("paid"), t("dueDate"), t("status")]} empty={t("empty")}>
              {p.invoices.map((i) => (
                <tr key={i.id}><Td>{allow("finance:read") ? <Link className="num hover:underline" href={`/finance/invoices/${i.id}`}>{i.number}</Link> : <span className="num">{i.number}</span>}</Td>
                  <Td className="num">{money(i.total, i.currency)}</Td><Td className="num">{money(i.amountPaid, i.currency)}</Td><Td>{date(i.dueDate)}</Td>
                  <Td><Badge tone={toneFor(i.status)}>{e("invoiceStatus", i.status)}</Badge></Td></tr>
              ))}
            </Table>
          </Card>
          <Card title={t("payments")} pad={false}>
            <Table head={[t("date"), t("name"), t("amount"), t("reference")]} empty={t("empty")}>
              {p.payments.map((x) => (
                <tr key={x.id}><Td>{date(x.receivedAt)}</Td><Td>{x.payerName}</Td><Td className="num">{money(x.amount, x.currency)}</Td><Td className="num text-xs">{x.reference ?? "—"}</Td></tr>
              ))}
            </Table>
          </Card>
        </div>
      )}

      {tab === "documents" && (
        <Card title={t("documents")}>
          <DocumentList docs={p.documents} t={t} e={e} date={date} back={back} canPublish={allow("documents:publish")} />
          {allow("documents:write") && <div className="mt-5 border-t border-ink-100 pt-5"><UploadForm t={t} e={e} customerId={id} back={back} /></div>}
        </Card>
      )}

      {tab === "comms" && (
        <Card title={t("communications")}>
          {p.interactions.length === 0 ? <Empty>{t("empty")}</Empty> : (
            <ol className="space-y-3">
              {p.interactions.map(({ i, userName }) => (
                <li key={i.id} className={`max-w-3xl rounded-2xl border p-3 ${i.direction === "IN" ? "border-sky-100 bg-sky-50/50" : "border-ink-100 bg-white ms-auto"}`}>
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                    <Badge tone={i.direction === "IN" ? "blue" : "gray"}>{e("interaction", i.type)} · {i.direction === "IN" ? t("inbound") : t("outbound")}</Badge>
                    <span>{userName ?? ""}</span><span>{dateTime(i.occurredAt)}</span>
                  </div>
                  {i.subject && <div className="text-sm font-medium">{i.subject}</div>}
                  <p className="whitespace-pre-wrap text-sm text-ink-700">{i.body}</p>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}

      {tab === "notes" && (
        <Card title={t("notes")}>
          <form action={addNoteAction} className="mb-5 flex gap-2">
            <input type="hidden" name="customerId" value={id} /><input type="hidden" name="back" value={back} />
            <Textarea name="body" required placeholder={t("addNote")} rows={2} />
            <SubmitButton className={btnClass("secondary")}>{t("add")}</SubmitButton>
          </form>
          <ul className="space-y-3">
            {p.notes.map(({ n, userName }) => (
              <li key={n.id} className="rounded-xl bg-sand-50 p-3"><p className="whitespace-pre-wrap text-sm">{n.body}</p><div className="mt-1 text-xs text-ink-500">{userName} · {dateTime(n.createdAt)}</div></li>
            ))}
          </ul>
        </Card>
      )}

      {tab === "tasks" && (
        <Card pad={false}>
          <Table head={[t("title"), t("dueAt"), t("priority"), t("status")]} empty={t("empty")}>
            {p.tasks.map((x) => (
              <tr key={x.id}><Td>{x.title}</Td><Td>{dateTime(x.dueAt)}</Td><Td><Badge tone={toneFor(x.priority)}>{e("priority", x.priority)}</Badge></Td><Td><Badge tone={toneFor(x.status)}>{e("taskStatus", x.status)}</Badge></Td></tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "history" && (
        <Card pad={false}>
          <Table head={[t("when"), t("user"), t("action"), t("entity"), t("changes")]} empty={t("empty")}>
            {p.auditTrail.map(({ a, userName }) => (
              <tr key={a.id} className="align-top">
                <Td className="whitespace-nowrap text-xs">{dateTime(a.createdAt)}</Td><Td>{userName ?? a.actorLabel ?? "—"}</Td>
                <Td><Badge>{a.action}</Badge></Td><Td className="text-xs">{a.entityType}<div className="text-ink-500">{a.summary}</div></Td>
                <Td className="text-xs text-ink-600">{a.changes ? Object.entries(a.changes).slice(0, 6).map(([k, v]) => <div key={k}><b>{k}</b>: <span className="text-ink-400">{String(v.from ?? "∅")}</span> → {String(v.to ?? "∅")}</div>) : "—"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
