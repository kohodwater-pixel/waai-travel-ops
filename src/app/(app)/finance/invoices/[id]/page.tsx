import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { getInvoice } from "@/server/finance";
import { ActionForm, Badge, Card, Flash, Input, KV, PageHeader, Table, Td, toneFor, LinkButton } from "@/components/ui";
import { invoiceWorkflowAction, unallocateAction } from "@/app/actions";

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const c = await pageCtx("finance:read", await searchParams);
  const { t, e, date, dateTime, money, allow, locale } = c;
  const inv = await getInvoice(c.user, id).catch(() => notFound());
  const allocs = await db.select({ a: schema.paymentAllocations, payerName: schema.payments.payerName, receivedAt: schema.payments.receivedAt, reference: schema.payments.reference })
    .from(schema.paymentAllocations).innerJoin(schema.payments, eq(schema.payments.id, schema.paymentAllocations.paymentId))
    .where(eq(schema.paymentAllocations.invoiceId, id)).orderBy(desc(schema.paymentAllocations.createdAt));
  const back = `/finance/invoices/${id}`;
  const due = Number(inv.total) - Number(inv.amountPaid);
  const issued = ["ISSUED", "PARTIALLY_PAID", "PAID"].includes(inv.status);
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3"><span className="num">{inv.number}</span><Badge tone={toneFor(inv.status)}>{e("invoiceStatus", inv.status)}</Badge></span>}
        subtitle={<Link href={`/customers/${inv.customerId}?tab=finance`} className="text-sky-700 hover:underline">{inv.customer.fullName}</Link>}
        actions={<>
          <LinkButton href={`/finance/invoices/${id}/print`} variant="secondary">PDF / {locale === "ar" ? "طباعة" : "Print"}</LinkButton>
          {inv.status === "DRAFT" && allow("invoices:write") && <ActionForm action={invoiceWorkflowAction} hidden={{ id, op: "submit", back }} label={t("submitForApproval")} />}
          {inv.status === "PENDING_APPROVAL" && allow("invoices:approve") && <>
            <ActionForm action={invoiceWorkflowAction} hidden={{ id, op: "approve", back }} label={t("approve")} />
            <ActionForm action={invoiceWorkflowAction} hidden={{ id, op: "reject", back }} label={t("reject")} variant="danger" />
          </>}
          {issued && allow("messages:write") && <ActionForm action={invoiceWorkflowAction} hidden={{ id, op: "send", back }} label={t("sendToCustomer")} variant="brand" />}
          {["ISSUED", "PARTIALLY_PAID"].includes(inv.status) && allow("messages:write") && <ActionForm action={invoiceWorkflowAction} hidden={{ id, op: "remind", back }} label={locale === "ar" ? "تذكير بالدفع" : "Payment reminder"} variant="secondary" />}
          {Number(inv.amountPaid) === 0 && inv.status !== "VOID" && allow("invoices:approve") && <ActionForm action={invoiceWorkflowAction} hidden={{ id, op: "void", back }} label={t("void")} variant="danger" confirm="?"><Input name="reason" placeholder={t("reason")} className="w-32" /></ActionForm>}
        </>} />
      <Flash {...c.flash} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title={t("items")} pad={false}>
            <Table head={[t("description"), t("quantity"), t("unitPrice"), t("total")]}>
              {inv.items.sort((a, b) => a.sortOrder - b.sortOrder).map((i) => (
                <tr key={i.id}><Td>{i.description}</Td><Td className="num">{Number(i.quantity)}</Td><Td className="num">{money(i.unitPrice, inv.currency)}</Td><Td className="num">{money(Number(i.quantity) * Number(i.unitPrice), inv.currency)}</Td></tr>
              ))}
            </Table>
          </Card>
          <Card title={t("allocations")} pad={false}>
            <Table head={[t("date"), locale === "ar" ? "المحوِّل" : "Payer", t("reference"), t("amount"), ""]} empty={t("empty")}>
              {allocs.map(({ a, payerName, receivedAt, reference }) => (
                <tr key={a.id}><Td className="text-xs">{date(receivedAt)}</Td><Td>{payerName}</Td><Td className="num text-xs">{reference ?? "—"}</Td><Td className="num">{money(a.amount, inv.currency)}</Td>
                  <Td>{allow("payments:allocate") && <ActionForm action={unallocateAction} hidden={{ id: a.id, back }} label="↩" variant="ghost" size="sm" confirm="?" />}</Td></tr>
              ))}
            </Table>
          </Card>
        </div>
        <Card title={t("overview")}>
          <KV items={[
            [t("subtotal"), <span key="a" className="num">{money(inv.subtotal, inv.currency)}</span>], [t("vat"), <span key="b" className="num">{money(inv.vatAmount, inv.currency)}</span>],
            [t("total"), <b key="c" className="num">{money(inv.total, inv.currency)}</b>], [t("paid"), <span key="d" className="num text-emerald-700">{money(inv.amountPaid, inv.currency)}</span>],
            [t("due"), <b key="e" className="num text-brand-600">{money(due, inv.currency)}</b>], [t("issueDate"), date(inv.issueDate)], [t("dueDate"), date(inv.dueDate)],
            [t("approver"), inv.approvedAt ? dateTime(inv.approvedAt) : "—"],
          ]} />
          {inv.requestId && <Link href={`/requests/${inv.requestId}`} className="mt-4 block text-sm text-sky-700 hover:underline">{t("request")} →</Link>}
        </Card>
      </div>
    </>
  );
}
