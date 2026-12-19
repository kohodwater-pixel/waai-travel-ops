import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { quoteWithItems } from "@/server/quotes";
import { ActionForm, Badge, Card, Flash, Input, KV, PageHeader, Select, Table, Td, toneFor } from "@/components/ui";
import { QuoteForm } from "@/components/quote-form";
import { quoteWorkflowAction, reviseQuoteAction, updateQuoteAction } from "@/app/actions";
import { SubmitButton, Textarea, btnClass } from "@/components/ui";

export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const c = await pageCtx("quotes:read", await searchParams);
  const { t, e, money, date, dateTime, allow, user, locale } = c;
  const q = await quoteWithItems(user, id).catch(() => notFound());
  const [req, customer, preparer, approver] = await Promise.all([
    db.query.requests.findFirst({ where: eq(schema.requests.id, q.requestId) }),
    db.query.customers.findFirst({ where: eq(schema.customers.id, q.customerId) }),
    q.preparedById ? db.query.users.findFirst({ where: eq(schema.users.id, q.preparedById) }) : null,
    q.approvedById ? db.query.users.findFirst({ where: eq(schema.users.id, q.approvedById) }) : null,
  ]);
  const back = `/quotes/${id}`;
  const editable = ["DRAFT", "REJECTED"].includes(q.status) && allow("quotes:write");
  const profit = Number(q.subtotal) - Number(q.discount) - Number(q.costTotal);
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3">{q.title}<Badge tone={toneFor(q.status)}>{e("quoteStatus", q.status)}</Badge></span>}
        subtitle={<><span className="num">{q.code} v{q.version}</span> · <Link href={`/requests/${q.requestId}`} className="text-sky-700 hover:underline">{req?.code}</Link> · <Link href={`/customers/${q.customerId}`} className="text-sky-700 hover:underline">{customer?.fullName}</Link></>}
        actions={<>
          {editable && <ActionForm action={quoteWorkflowAction} hidden={{ id, op: "submit", back }} label={t("submitForApproval")} />}
          {q.status === "PENDING_APPROVAL" && allow("quotes:approve") && <>
            <ActionForm action={quoteWorkflowAction} hidden={{ id, op: "approve", back }} label={t("approve")}><Input name="comment" placeholder={t("comment")} className="w-40" /></ActionForm>
            <ActionForm action={quoteWorkflowAction} hidden={{ id, op: "reject", back }} label={t("reject")} variant="danger" />
          </>}
          {["APPROVED", "SENT"].includes(q.status) && allow("messages:write") && (
            <ActionForm action={quoteWorkflowAction} hidden={{ id, op: "send", back }} label={t("sendToCustomer")} variant="brand">
              <Select name="channel" options={[{ value: "EMAIL", label: "Email" }, { value: "WHATSAPP", label: "WhatsApp" }]} className="w-28" />
            </ActionForm>
          )}
        </>} />
      <Flash {...c.flash} />
      {["APPROVED", "SENT"].includes(q.status) && allow("quotes:write") && (
        <Card className="mb-6" title={t("recordResponse")}>
          <div className="flex flex-wrap gap-2">
            <ActionForm action={quoteWorkflowAction} hidden={{ id, op: "accepted", back }} label={t("customerAccepted")}><Input name="comment" placeholder={t("notes")} className="w-56" /></ActionForm>
            <ActionForm action={quoteWorkflowAction} hidden={{ id, op: "declined", back }} label={t("customerRejected")} variant="danger" />
          </div>
        </Card>
      )}
      {q.status === "ACCEPTED" && user.role === "SUPER_ADMIN" && (
        <Card className="mb-6" title={locale === "ar" ? "تعديل سعر البيع بعد القبول" : "Revise price after acceptance"}>
          <p className="mb-3 text-sm text-ink-500">{locale === "ar"
            ? "ينشئ نسخة جديدة من العرض بالسعر الجديد، ويلغي الفاتورة الحالية ويصدر بديلة، وينقل نفس الدفعات إليها. كل خطوة تُسجَّل في سجل التدقيق."
            : "Creates a new quote version, voids the current invoice, issues a replacement and moves the same payments to it. Every step is audited."}</p>
          <form action={reviseQuoteAction} className="space-y-3">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="count" value={q.items.length} />
            {q.items.map((i, k) => (
              <div key={i.id} className="grid gap-2 sm:grid-cols-3 sm:items-center">
                <Input name={`desc_${k}`} required defaultValue={i.description} aria-label={t("description")} />
                <Input name={`price_${k}`} type="number" step="0.01" min="0" required defaultValue={Number(i.unitPrice)} aria-label={t("unitPrice")} />
                <Input name={`cost_${k}`} type="number" step="0.01" min="0" required defaultValue={Number(i.unitCost)} aria-label={t("unitCost")} />
              </div>
            ))}
            <Textarea name="terms" defaultValue={q.terms ?? ""} placeholder={t("terms")} />
            <Input name="invoiceNotes" placeholder={locale === "ar" ? "ملاحظة الفاتورة البديلة (اختياري)" : "Replacement invoice note (optional)"} />
            <Input name="reason" required placeholder={locale === "ar" ? "سبب التعديل" : "Reason"} />
            <SubmitButton className={btnClass("primary")}>{locale === "ar" ? "تعديل السعر" : "Revise price"}</SubmitButton>
          </form>
        </Card>
      )}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Card title={t("items")}>
            {editable ? (
              <QuoteForm action={updateQuoteAction} t={t} e={e} hidden={{ id, back }} initial={{
                title: q.title, currency: q.currency, discount: q.discount, vatRate: q.vatRate, validUntil: q.validUntil, terms: q.terms, notesForCustomer: q.notesForCustomer,
                items: q.items.map((i) => ({ type: i.type, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, unitCost: i.unitCost, supplierOfferId: i.supplierOfferId })),
              }} />
            ) : (
              <>
                <Table head={[t("type"), t("description"), t("quantity"), t("unitPrice"), t("unitCost"), t("total")]}>
                  {q.items.map((i) => (
                    <tr key={i.id}><Td>{e("bookingType", i.type)}</Td><Td>{i.description}</Td><Td className="num">{Number(i.quantity)}</Td>
                      <Td className="num">{money(i.unitPrice, q.currency)}</Td><Td className="num text-ink-500">{money(i.unitCost, q.currency)}</Td>
                      <Td className="num">{money(Number(i.quantity) * Number(i.unitPrice), q.currency)}</Td></tr>
                  ))}
                </Table>
                {q.terms && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm">{q.terms}</p>}
              </>
            )}
          </Card>
        </div>
        <Card title={t("overview")}>
          <KV items={[
            [t("subtotal"), <span key="s" className="num">{money(q.subtotal, q.currency)}</span>], [t("discount"), <span key="d" className="num">{money(q.discount, q.currency)}</span>],
            [`${t("vat")} ${Number(q.vatRate)}%`, <span key="v" className="num">{money(q.vatAmount, q.currency)}</span>], [t("total"), <b key="t" className="num">{money(q.total, q.currency)}</b>],
            [t("cost"), <span key="c" className="num">{money(q.costTotal, q.currency)}</span>], [t("profit"), <span key="p" className="num text-emerald-700">{money(profit, q.currency)}</span>],
            [t("validUntil"), date(q.validUntil)], [locale === "ar" ? "أعدّه" : "Prepared by", preparer?.name],
            [t("approver"), approver ? `${approver.name} · ${dateTime(q.approvedAt)}` : "—"], [locale === "ar" ? "أُرسل" : "Sent", dateTime(q.sentAt)],
          ]} />
        </Card>
      </div>
    </>
  );
}
