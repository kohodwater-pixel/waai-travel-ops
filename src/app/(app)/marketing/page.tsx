import { pageCtx, type SP } from "@/lib/page";
import { contentIdeas, frequentQuestions, listContent } from "@/server/marketing";
import { ActionForm, Badge, Card, Field, Flash, Input, PageHeader, Select, Textarea, toneFor, SubmitButton, btnClass } from "@/components/ui";
import { contentWorkflowAction, saveContentAction } from "@/app/actions";

const CH = ["INSTAGRAM", "SNAPCHAT", "TIKTOK", "X", "WHATSAPP", "EMAIL"];

export default async function MarketingPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("marketing:read", await searchParams);
  const { t, e, dateTime, allow, user, locale } = c;
  const [faqs, ideas, items] = await Promise.all([frequentQuestions(user), contentIdeas(user), listContent(user)]);
  const back = "/marketing";
  return (
    <>
      <PageHeader title={t("marketing")} />
      <Flash {...c.flash} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6">
          <Card title={t("faqs")}>
            {faqs.length === 0 ? <p className="text-sm text-ink-400">{t("empty")}</p> : (
              <ul className="space-y-3">{faqs.map((f) => (
                <li key={f.category}><div className="flex justify-between text-sm font-medium"><span>{e("inquiryCategory", f.category)}</span><span className="num">{f.count}</span></div>
                  <div className="mt-1 flex flex-wrap gap-1">{f.topTerms.map((x) => <Badge key={x.term} tone="sand">{x.term} · {x.n}</Badge>)}</div>
                  {f.samples[0] && <p className="mt-1 line-clamp-2 text-xs text-ink-500">“{f.samples[0]}”</p>}
                </li>))}</ul>
            )}
          </Card>
          <Card title={t("ideas")}>
            <ul className="space-y-3">{ideas.map((idea, i) => (
              <li key={i} className="rounded-xl border border-ink-100 p-3">
                <div className="text-sm font-medium">{idea.title}</div><div className="text-xs text-ink-500">{idea.sourceNote}</div>
                {allow("marketing:write") && <ActionForm action={saveContentAction} hidden={{ kind: "POST", title: idea.title, idea: idea.body, sourceNote: idea.sourceNote, draft: "1", channels: idea.channels[0], back }} label={t("useIdea")} variant="secondary" size="sm" className="mt-2" />}
              </li>))}</ul>
          </Card>
        </div>
        <div className="space-y-4 xl:col-span-2">
          {allow("marketing:write") && (
            <Card title={t("draftPost")}>
              <form action={saveContentAction} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="back" value={back} /><input type="hidden" name="kind" value="POST" />
                <Field label={t("title")} className="sm:col-span-2"><Input name="title" required /></Field>
                <Field label={t("body")} className="sm:col-span-2" hint={locale === "ar" ? "اتركه مختصراً واضغط «تجهيز منشور» لصياغته تلقائياً، أو اكتبه كاملاً واحفظ." : "Leave it short and press “Draft post” to format it, or write it fully and save."}><Textarea name="body" rows={4} /></Field>
                <Field label={t("channels")}><Select name="channels" options={CH.map((x) => ({ value: x, label: x }))} /></Field>
                <Field label={t("scheduledAt")}><Input name="scheduledAt" type="datetime-local" /></Field>
                <div className="flex gap-2 sm:col-span-2">
                  <SubmitButton name="draft" value="1" className={btnClass("secondary")}>{t("draftPost")}</SubmitButton>
                  <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
                </div>
              </form>
            </Card>
          )}
          {items.map((p) => (
            <Card key={p.id} title={<span className="flex items-center gap-2">{p.title}<Badge tone={toneFor(p.status)}>{e("contentStatus", p.status)}</Badge></span>}
              actions={<span className="text-xs text-ink-400">{p.channels.join(" · ")} {p.scheduledAt && `· ${dateTime(p.scheduledAt)}`}</span>}>
              {["IDEA", "DRAFT"].includes(p.status) && allow("marketing:write") ? (
                <form action={saveContentAction} className="space-y-2">
                  <input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="kind" value={p.kind} />
                  <Input name="title" defaultValue={p.title} />
                  <Textarea name="body" defaultValue={p.body ?? ""} rows={6} />
                  {p.channels.map((ch) => <input key={ch} type="hidden" name="channels" value={ch} />)}
                  <div className="flex gap-2"><SubmitButton className={btnClass("secondary", "sm")}>{t("save")}</SubmitButton></div>
                </form>
              ) : <pre className="whitespace-pre-wrap font-sans text-sm text-ink-700">{p.body}</pre>}
              {p.sourceNote && <p className="mt-2 text-xs text-ink-400">{p.sourceNote}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {["DRAFT"].includes(p.status) && allow("marketing:write") && <ActionForm action={contentWorkflowAction} hidden={{ id: p.id, op: "submit", back }} label={t("submitForApproval")} size="sm" />}
                {p.status === "PENDING_APPROVAL" && allow("marketing:approve") && <>
                  <ActionForm action={contentWorkflowAction} hidden={{ id: p.id, op: "approve", back }} label={t("approve")} size="sm" />
                  <ActionForm action={contentWorkflowAction} hidden={{ id: p.id, op: "reject", back }} label={t("reject")} variant="danger" size="sm" />
                </>}
                {p.status === "APPROVED" && allow("marketing:write") && <ActionForm action={contentWorkflowAction} hidden={{ id: p.id, op: "published", back }} label={t("markPublished")} variant="secondary" size="sm" />}
              </div>
            </Card>
          ))}
        </div>
      </div>
    </>
  );
}
