import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx, type SP } from "@/lib/page";
import { getInquiry } from "@/server/service";
import { Badge, Card, Field, Flash, Input, KV, PageHeader, Textarea, toneFor, SubmitButton, btnClass, ActionForm } from "@/components/ui";
import { inquiryAction } from "@/app/actions";

export default async function InquiryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const c = await pageCtx("service:read", await searchParams);
  const { t, e, dateTime, allow, locale } = c;
  const { i, customerName } = await getInquiry(c.user, id).catch(() => notFound());
  const back = `/service/${id}`;
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3"><span className="num">{i.code}</span><Badge tone={i.category === "COMPLAINT" ? "red" : "blue"}>{e("inquiryCategory", i.category)}</Badge><Badge tone={toneFor(i.status)}>{e("inquiryStatus", i.status)}</Badge></span>}
        subtitle={<>{i.customerId ? <Link href={`/customers/${i.customerId}`} className="text-sky-700 hover:underline">{customerName}</Link> : "—"} · {e("interaction", i.channel)} · {dateTime(i.createdAt)}</>}
        actions={allow("service:write") && i.status !== "ESCALATED" && <ActionForm action={inquiryAction} hidden={{ id, op: "escalate", back }} label={t("escalate")} variant="secondary"><Input name="reason" placeholder={t("reason")} className="w-48" /></ActionForm>} />
      <Flash {...c.flash} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title={t("message")}>{i.subject && <div className="mb-2 font-medium">{i.subject}</div>}<p className="whitespace-pre-wrap text-sm">{i.message}</p></Card>
          {allow("service:write") && (
            <Card title={t("finalReply")}>
              <form action={inquiryAction} className="space-y-3">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
                <Field label={t("suggestedReply")} hint={locale === "ar" ? "راجع الرد وعدّله قبل الحفظ. الإرسال للعميل يمر بالموافقة." : "Review and edit. Sending to the customer goes through approval."}>
                  <Textarea name="finalReply" rows={8} defaultValue={i.finalReply ?? i.suggestedReply ?? ""} required />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="op" value="respond" className={btnClass("secondary")}>{t("respond")}</SubmitButton>
                  <SubmitButton name="op" value="send" className={btnClass("brand")}>{t("sendToCustomer")}</SubmitButton>
                  <SubmitButton name="op" value="resolve" className={btnClass("primary")}>{t("resolve")}</SubmitButton>
                </div>
              </form>
            </Card>
          )}
        </div>
        <Card title={t("overview")}>
          <KV items={[[t("priority"), <Badge key="p" tone={toneFor(i.priority)}>{e("priority", i.priority)}</Badge>], [locale === "ar" ? "أول رد" : "First response", dateTime(i.firstResponseAt)], [locale === "ar" ? "الحل" : "Resolved", dateTime(i.resolvedAt)], [t("request"), i.requestId ? <Link key="r" href={`/requests/${i.requestId}`} className="text-sky-700">→</Link> : "—"]]} />
        </Card>
      </div>
    </>
  );
}
