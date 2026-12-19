import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listArticles, listInquiries } from "@/server/service";
import { listCustomers } from "@/server/crm";
import { Badge, Card, Field, Flash, Input, PageHeader, Select, Table, Tabs, Td, Textarea, toneFor, SubmitButton, btnClass } from "@/components/ui";
import { createInquiryAction, saveArticleAction } from "@/app/actions";

const CATS = ["BOOKING_QUESTION", "PRICE_REQUEST", "CHANGE_REQUEST", "CANCELLATION", "PAYMENT", "DOCUMENTS", "COMPLAINT", "GENERAL"];

export default async function ServicePage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("service:read", await searchParams);
  const { t, e, dateTime, allow, user, duration } = c;
  const tab = c.one("tab") ?? "inbox";
  const back = `/service?tab=${tab}`;
  const status = c.one("status");
  const [rows, arts, customers] = await Promise.all([listInquiries(user, status), listArticles(user), listCustomers(user, { limit: 500 })]);
  const tabs = [{ key: "inbox", label: t("inquiries"), count: rows.filter((r) => ["NEW", "ESCALATED", "IN_PROGRESS"].includes(r.i.status)).length }, { key: "knowledge", label: t("knowledge"), count: arts.length }].map((x) => ({ ...x, href: `/service?tab=${x.key}` }));
  return (
    <>
      <PageHeader title={t("service")} />
      <Flash {...c.flash} />
      <Tabs tabs={tabs} active={tab} />
      {tab === "inbox" && (
        <div className="grid gap-6 xl:grid-cols-3">
          <Card pad={false} className="xl:col-span-2">
            <form className="flex gap-2 border-b border-ink-100 p-4">
              <input type="hidden" name="tab" value="inbox" />
              <Select name="status" defaultValue={status ?? ""} placeholder={t("all")} options={["NEW", "IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"].map((s) => ({ value: s, label: e("inquiryStatus", s) }))} className="max-w-xs" />
              <button className={btnClass("secondary")}>{t("filter")}</button>
            </form>
            <Table head={[t("code"), t("customer"), t("message"), t("category"), t("priority"), t("assignee"), t("status"), t("date")]} empty={t("empty")}>
              {rows.map(({ i, customerName, assigneeName }) => (
                <tr key={i.id} className="hover:bg-ink-50">
                  <Td><Link href={`/service/${i.id}`} className="num text-xs font-medium text-sky-700">{i.code}</Link></Td>
                  <Td>{customerName ?? "—"}</Td>
                  <Td className="max-w-xs"><Link href={`/service/${i.id}`} className="line-clamp-2 text-sm hover:underline">{i.message}</Link></Td>
                  <Td><Badge tone={i.category === "COMPLAINT" ? "red" : "blue"}>{e("inquiryCategory", i.category)}</Badge></Td>
                  <Td><Badge tone={toneFor(i.priority)}>{e("priority", i.priority)}</Badge></Td>
                  <Td className="text-xs">{assigneeName ?? "—"}</Td>
                  <Td><Badge tone={toneFor(i.status)}>{e("inquiryStatus", i.status)}</Badge></Td>
                  <Td className="whitespace-nowrap text-xs">{dateTime(i.createdAt)}{!i.firstResponseAt && ["NEW", "ESCALATED"].includes(i.status) && <div className="text-brand-600">{duration(i.createdAt)}</div>}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          {allow("service:write") && (
            <Card title={t("newInquiry")}>
              <form action={createInquiryAction} className="space-y-3">
                <input type="hidden" name="back" value={back} />
                <Field label={t("customer")}><Select name="customerId" placeholder="—" options={customers.map((x) => ({ value: x.id, label: x.fullName }))} /></Field>
                <Field label={t("channel")}><Select name="channel" options={["WHATSAPP", "CALL", "EMAIL", "SMS", "MEETING"].map((x) => ({ value: x, label: e("interaction", x) }))} /></Field>
                <Field label={t("subject")}><Input name="subject" /></Field>
                <Field label={t("message") + " *"}><Textarea name="message" required rows={5} /></Field>
                <p className="text-xs text-ink-500">{c.locale === "ar" ? "يصنّف مساعد التصنيف الرسالة ويقترح مساعد الردود رداً، وتُحوَّل الشكاوى تلقائياً للمسؤول." : "The classifier categorises it, the reply suggester drafts a reply, and complaints are routed automatically."}</p>
                <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
              </form>
            </Card>
          )}
        </div>
      )}
      {tab === "knowledge" && (
        <div className="grid gap-6 xl:grid-cols-3">
          <div className="space-y-3 xl:col-span-2">
            {arts.length === 0 && <Card><p className="text-sm text-ink-500">{t("empty")}</p></Card>}
            {arts.map((a) => (
              <details key={a.id} className="rounded-2xl border border-ink-100 bg-white">
                <summary className="flex items-center justify-between gap-2 px-5 py-3 text-sm font-medium">{a.question}<span className="flex gap-1">{a.isFaq && <Badge tone="sand">FAQ</Badge>}<Badge tone="blue">{e("inquiryCategory", a.category)}</Badge></span></summary>
                <div className="border-t border-ink-100 p-5">
                  {allow("service:write") ? (
                    <form action={saveArticleAction} className="space-y-2">
                      <input type="hidden" name="id" value={a.id} /><input type="hidden" name="back" value={back} />
                      <Input name="question" defaultValue={a.question} required />
                      <Textarea name="answer" defaultValue={a.answer} required rows={4} />
                      <div className="grid grid-cols-2 gap-2"><Select name="category" defaultValue={a.category} options={CATS.map((x) => ({ value: x, label: e("inquiryCategory", x) }))} /><Input name="keywords" defaultValue={a.keywords.join(", ")} placeholder={t("keywords")} /></div>
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isFaq" defaultChecked={a.isFaq} />{t("isFaq")}</label>
                      <SubmitButton className={btnClass("secondary", "sm")}>{t("save")}</SubmitButton>
                    </form>
                  ) : <p className="whitespace-pre-wrap text-sm">{a.answer}</p>}
                </div>
              </details>
            ))}
          </div>
          {allow("service:write") && (
            <Card title={t("newArticle")}>
              <form action={saveArticleAction} className="space-y-3">
                <input type="hidden" name="back" value={back} />
                <Field label={t("question")}><Input name="question" required /></Field>
                <Field label={t("answer")}><Textarea name="answer" required rows={5} /></Field>
                <Field label={t("category")}><Select name="category" options={CATS.map((x) => ({ value: x, label: e("inquiryCategory", x) }))} /></Field>
                <Field label={t("keywords")} hint={c.locale === "ar" ? "مفصولة بفواصل" : "comma separated"}><Input name="keywords" /></Field>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isFaq" />{t("isFaq")}</label>
                <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
              </form>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
