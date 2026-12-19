import Link from "next/link";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { listInvoices, listPayments, receivables, suggestMatches } from "@/server/finance";
import { listCustomers } from "@/server/crm";
import { ActionForm, Badge, Card, Field, Flash, Input, LinkButton, PageHeader, Select, Stat, Table, Tabs, Td, Textarea, toneFor, SubmitButton, btnClass } from "@/components/ui";
import { allocateAction, recordExpenseAction, recordPaymentAction } from "@/app/actions";

export default async function FinancePage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("finance:read", await searchParams);
  const { t, e, date, money, allow, user, locale } = c;
  const tab = c.one("tab") ?? "invoices";
  const back = `/finance?tab=${tab}`;
  const [invoices, payments, rec] = await Promise.all([listInvoices(user), listPayments(user), receivables(user)]);
  const dueTotal = rec.reduce((s, r) => s + Number(r.due), 0);
  const overdue = rec.reduce((s, r) => s + Number(r.overdue), 0);
  const unalloc = payments.reduce((s, p) => s + Number(p.amount) - Number(p.allocated), 0);
  const tabs = [
    { key: "invoices", label: t("invoices"), count: invoices.length }, { key: "payments", label: t("payments"), count: payments.length },
    { key: "matching", label: t("matching") }, { key: "receivables", label: t("receivables"), count: rec.length }, { key: "expenses", label: t("expenses") },
  ].map((x) => ({ ...x, href: `/finance?tab=${x.key}` }));
  return (
    <>
      <PageHeader title={t("finance")} actions={allow("invoices:write") && <LinkButton href="/finance/invoices/new">{t("newInvoice")}</LinkButton>} />
      <Flash {...c.flash} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t("receivable")} value={money(dueTotal)} tone="brand" />
        <Stat label={t("overdue")} value={money(overdue)} tone={overdue ? "brand" : "ink"} />
        <Stat label={t("unallocated")} value={money(unalloc)} tone="sand" />
        <Stat label={t("pendingApprovals")} value={invoices.filter((i) => i.inv.status === "PENDING_APPROVAL").length} tone="amber" href="/approvals" />
      </div>
      <Tabs tabs={tabs} active={tab} />

      {tab === "invoices" && (
        <Card pad={false}>
          <Table head={[t("code"), t("customer"), t("issueDate"), t("dueDate"), t("total"), t("paid"), t("due"), t("status")]} empty={t("empty")}>
            {invoices.map(({ inv, customerName }) => (
              <tr key={inv.id} className="hover:bg-ink-50">
                <Td><Link href={`/finance/invoices/${inv.id}`} className="num font-medium hover:underline">{inv.number}</Link></Td>
                <Td><Link href={`/customers/${inv.customerId}?tab=finance`} className="hover:underline">{customerName}</Link></Td>
                <Td>{date(inv.issueDate)}</Td>
                <Td className={inv.dueDate && new Date(inv.dueDate) < new Date() && ["ISSUED", "PARTIALLY_PAID"].includes(inv.status) ? "font-semibold text-brand-600" : ""}>{date(inv.dueDate)}</Td>
                <Td className="num">{money(inv.total, inv.currency)}</Td><Td className="num">{money(inv.amountPaid, inv.currency)}</Td>
                <Td className="num font-medium">{money(Number(inv.total) - Number(inv.amountPaid), inv.currency)}</Td>
                <Td><Badge tone={toneFor(inv.status)}>{e("invoiceStatus", inv.status)}</Badge></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "payments" && <PaymentsTab payments={payments} back={back} />}
      {tab === "matching" && <MatchingTab back={back} />}

      {tab === "receivables" && (
        <Card pad={false}>
          <Table head={[t("customer"), t("invoices"), t("total"), t("paid"), t("due"), t("overdue"), t("dueDate")]} empty={t("empty")}>
            {rec.map((r) => (
              <tr key={r.customer_id} className="hover:bg-ink-50">
                <Td><Link href={`/customers/${r.customer_id}?tab=finance`} className="font-medium hover:underline">{r.full_name}</Link> <span className="num text-xs text-ink-400">{r.code}</span></Td>
                <Td className="num">{r.invoices}</Td><Td className="num">{money(r.total)}</Td><Td className="num">{money(r.paid)}</Td>
                <Td className="num font-semibold">{money(r.due)}</Td><Td className={`num ${Number(r.overdue) > 0 ? "text-brand-600" : ""}`}>{money(r.overdue)}</Td><Td>{date(r.next_due)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "expenses" && <ExpensesTab back={back} />}
    </>
  );

  async function PaymentsTab({ payments, back }: { payments: Awaited<ReturnType<typeof listPayments>>; back: string }) {
    const customers = await listCustomers(user, { limit: 500 });
    return (
      <div className="grid gap-6 xl:grid-cols-3">
        <Card pad={false} className="xl:col-span-2">
          <Table head={[t("date"), locale === "ar" ? "المحوِّل" : "Payer", t("customer"), t("amount"), t("unallocated"), t("reference"), t("method")]} empty={t("empty")}>
            {payments.map((p) => {
              const free = Number(p.amount) - Number(p.allocated);
              return (
                <tr key={p.id}>
                  <Td className="text-xs">{date(p.received_at)}</Td><Td className="font-medium">{p.payer_name}</Td>
                  <Td>{p.customer_id ? <Link href={`/customers/${p.customer_id}?tab=finance`} className="hover:underline">{p.customer_name}</Link> : <Badge tone="amber">{locale === "ar" ? "غير محدد" : "Unassigned"}</Badge>}</Td>
                  <Td className="num">{money(p.amount, p.currency)}</Td><Td className={`num ${free > 0 ? "text-sand-600 font-medium" : "text-ink-400"}`}>{money(free, p.currency)}</Td>
                  <Td className="num text-xs">{p.reference ?? "—"}</Td><Td className="text-xs">{e("paymentMethod", p.method)}</Td>
                </tr>
              );
            })}
          </Table>
        </Card>
        {allow("payments:write") && (
          <Card title={t("newPayment")}>
            <form action={recordPaymentAction} className="space-y-3">
              <input type="hidden" name="back" value={back} />
              <Field label={(locale === "ar" ? "اسم المحوِّل كما في البنك" : "Payer name as on bank") + " *"}><Input name="payerName" required /></Field>
              <Field label={t("customer")}><Select name="customerId" placeholder="—" options={customers.map((x) => ({ value: x.id, label: x.fullName }))} /></Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label={t("amount") + " *"} className="col-span-2"><Input name="amount" type="number" step="0.01" required dir="ltr" /></Field>
                <Field label={t("currency")}><Select name="currency" options={["SAR", "EUR", "USD"].map((x) => ({ value: x, label: x }))} /></Field>
              </div>
              <Field label={t("date") + " *"}><Input name="receivedAt" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /></Field>
              <Field label={t("method")}><Select name="method" options={["BANK_TRANSFER", "CASH", "CARD", "ONLINE", "OTHER"].map((m) => ({ value: m, label: e("paymentMethod", m) }))} /></Field>
              <Field label={t("reference")}><Input name="reference" dir="ltr" /></Field>
              <Field label={t("notes")}><Textarea name="notes" rows={2} /></Field>
              <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
            </form>
          </Card>
        )}
      </div>
    );
  }

  async function MatchingTab({ back }: { back: string }) {
    const sugg = allow("payments:allocate") ? await suggestMatches(user) : [];
    const openInv = await db.select({ inv: schema.invoices, customerName: schema.customers.fullName }).from(schema.invoices)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.invoices.customerId)).where(inArray(schema.invoices.status, ["ISSUED", "PARTIALLY_PAID"])).orderBy(asc(schema.invoices.dueDate));
    return (
      <div className="space-y-3">
        {sugg.length === 0 && <Card><p className="text-sm text-ink-500">{t("empty")}</p></Card>}
        {sugg.map((p) => (
          <Card key={p.paymentId}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><div className="font-medium">{p.payerName}</div><div className="text-xs text-ink-500">{date(p.receivedAt)} · {t("unallocated")}: <b className="num">{money(p.freeCents / 100, p.currency)}</b></div></div>
              <ActionForm action={allocateAction} hidden={{ paymentId: p.paymentId, back }} label={t("allocate")}>
                <Select name="invoiceId" required defaultValue={p.candidates[0]?.invoiceId ?? ""} placeholder="—"
                  options={[...p.candidates.map((x) => ({ value: x.invoiceId, label: `★ ${x.number} · ${x.customerName} · ${(x.dueCents / 100).toFixed(2)} (${x.score}%)` })),
                    ...openInv.filter((o) => !p.candidates.some((x) => x.invoiceId === o.inv.id) && o.inv.currency === p.currency).map((o) => ({ value: o.inv.id, label: `${o.inv.number} · ${o.customerName} · ${(Number(o.inv.total) - Number(o.inv.amountPaid)).toFixed(2)}` }))]}
                  className="w-80" />
                <Input name="amount" defaultValue={(Math.min(p.freeCents, p.candidates[0]?.dueCents ?? p.freeCents) / 100).toFixed(2)} className="w-28" dir="ltr" />
              </ActionForm>
            </div>
          </Card>
        ))}
      </div>
    );
  }

  async function ExpensesTab({ back }: { back: string }) {
    const rows = await db.select({ x: schema.expenses, supplierName: schema.suppliers.name }).from(schema.expenses).leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.expenses.supplierId)).orderBy(desc(schema.expenses.paidAt)).limit(300);
    const suppliers = await db.select().from(schema.suppliers).orderBy(asc(schema.suppliers.name));
    return (
      <div className="grid gap-6 xl:grid-cols-3">
        <Card pad={false} className="xl:col-span-2">
          <Table head={[t("date"), t("description"), t("supplier"), t("amount")]} empty={t("empty")}>
            {rows.map(({ x, supplierName }) => <tr key={x.id}><Td className="text-xs">{date(x.paidAt)}</Td><Td>{x.description}</Td><Td>{supplierName ?? "—"}</Td><Td className="num">{money(x.amount, x.currency)}</Td></tr>)}
          </Table>
        </Card>
        {allow("payments:write") && (
          <Card title={t("expenses")}>
            <form action={recordExpenseAction} className="space-y-3">
              <input type="hidden" name="back" value={back} />
              <Field label={t("description")}><Input name="description" required /></Field>
              <Field label={t("supplier")}><Select name="supplierId" placeholder="—" options={suppliers.map((s) => ({ value: s.id, label: s.name }))} /></Field>
              <div className="grid grid-cols-3 gap-2"><Field label={t("amount")} className="col-span-2"><Input name="amount" type="number" step="0.01" required dir="ltr" /></Field>
                <Field label={t("currency")}><Select name="currency" options={["SAR", "EUR", "USD"].map((x) => ({ value: x, label: x }))} /></Field></div>
              <Field label={t("date")}><Input name="paidAt" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /></Field>
              <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
            </form>
          </Card>
        )}
      </div>
    );
  }
}
