import Link from "next/link";
import { notFound } from "next/navigation";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { getMessage } from "@/server/messages";
import { ActionForm, Badge, Card, Field, Flash, Input, KV, PageHeader, Textarea, toneFor, SubmitButton, btnClass } from "@/components/ui";
import { messageAction } from "@/app/actions";

export default async function MessagePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const c = await pageCtx("messages:write", await searchParams);
  const { t, e, dateTime, allow, locale } = c;
  const m = await getMessage(c.user, id).catch(() => notFound());
  const [customer, creator, approver, docs] = await Promise.all([
    m.customerId ? db.query.customers.findFirst({ where: eq(schema.customers.id, m.customerId) }) : null,
    m.createdById ? db.query.users.findFirst({ where: eq(schema.users.id, m.createdById) }) : null,
    m.approvedById ? db.query.users.findFirst({ where: eq(schema.users.id, m.approvedById) }) : null,
    m.attachmentIds.length ? db.select().from(schema.documents).where(inArray(schema.documents.id, m.attachmentIds)) : [],
  ]);
  const back = `/messages/${id}`;
  const editable = ["DRAFT", "REJECTED"].includes(m.status);
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3">{m.subject ?? e("purpose", m.purpose)}<Badge tone={toneFor(m.status)}>{e("messageStatus", m.status)}</Badge></span>}
        subtitle={<>{m.channel} · {e("purpose", m.purpose)} {customer && <>· <Link href={`/customers/${customer.id}`} className="text-sky-700 hover:underline">{customer.fullName}</Link></>}</>} />
      <Flash {...c.flash} />
      {m.status === "FAILED" && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          {locale === "ar" ? "لم تُرسل الرسالة. السبب: " : "Not sent. Reason: "}<code dir="ltr">{m.error}</code>
          <div className="mt-1 text-xs">{locale === "ar" ? "فعّل واختبر قناة الإرسال من الإعدادات ← التكاملات، ثم أعد المحاولة." : "Enable and test the channel under Settings → Integrations, then retry."}</div>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <form action={messageAction} className="space-y-4">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
            <Field label={t("to_address")}><Input name="toAddress" defaultValue={m.toAddress} readOnly={!editable} dir="ltr" /></Field>
            <Field label={t("subject")}><Input name="subject" defaultValue={m.subject ?? ""} readOnly={!editable} /></Field>
            <Field label={t("body")}><Textarea name="body" defaultValue={m.body} rows={14} readOnly={!editable} /></Field>
            {editable && (
              <div className="flex gap-2">
                <SubmitButton name="op" value="save" className={btnClass("secondary")}>{t("save")}</SubmitButton>
                <SubmitButton name="op" value="submit" className={btnClass("primary")}>{t("submitForApproval")}</SubmitButton>
              </div>
            )}
          </form>
        </Card>
        <div className="space-y-6">
          <Card title={t("overview")}>
            <KV items={[[locale === "ar" ? "أعدّها" : "Prepared by", creator?.name], [t("approver"), approver ? `${approver.name} · ${dateTime(m.approvedAt)}` : "—"], [locale === "ar" ? "أُرسلت" : "Sent", dateTime(m.sentAt)], [locale === "ar" ? "حساسة/مالية" : "Financial", m.financial ? t("yes") : t("no")]]} />
            {docs.length > 0 && <div className="mt-4"><div className="text-xs text-ink-500">{t("attachments")}</div>{docs.map((d) => <a key={d.id} href={`/api/documents/${d.id}`} className="block text-sm text-sky-700">{d.fileName}</a>)}</div>}
          </Card>
          {m.status === "PENDING_APPROVAL" && allow("messages:approve") && (
            <Card title={t("approvals")}>
              <div className="space-y-2">
                <ActionForm action={messageAction} hidden={{ id, op: "approve", back }} label={`${t("approve")} + ${t("submit")}`}><Input name="comment" placeholder={t("comment")} /></ActionForm>
                <ActionForm action={messageAction} hidden={{ id, op: "reject", back }} label={t("reject")} variant="danger"><Input name="comment" placeholder={t("reason")} /></ActionForm>
              </div>
            </Card>
          )}
          {m.status === "FAILED" && allow("messages:approve") && <ActionForm action={messageAction} hidden={{ id, op: "retry", back }} label={t("sendNow")} />}
        </div>
      </div>
    </>
  );
}
