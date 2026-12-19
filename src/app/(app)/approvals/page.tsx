import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { pendingApprovals } from "@/server/admin";
import { ActionForm, Badge, Card, Empty, Flash, Input, PageHeader } from "@/components/ui";
import { approvalAction } from "@/app/actions";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx(undefined, await searchParams);
  const { t, e, user, dateTime, money } = c;
  const rows = await pendingApprovals(user);
  const ids = (type: string) => rows.filter((r) => r.a.entityType === type).map((r) => r.a.entityId);
  const [qs, invs, msgs, cont] = await Promise.all([
    ids("QUOTE").length ? db.select().from(schema.quotes).where(inArray(schema.quotes.id, ids("QUOTE"))) : [],
    ids("INVOICE").length ? db.select().from(schema.invoices).where(inArray(schema.invoices.id, ids("INVOICE"))) : [],
    ids("MESSAGE").length ? db.select().from(schema.outboundMessages).where(inArray(schema.outboundMessages.id, ids("MESSAGE"))) : [],
    ids("CONTENT").length ? db.select().from(schema.contentItems).where(inArray(schema.contentItems.id, ids("CONTENT"))) : [],
  ]);
  const link = (type: string, id: string) => {
    if (type === "QUOTE") return `/quotes/${id}`;
    if (type === "INVOICE") return `/finance/invoices/${id}`;
    if (type === "MESSAGE") return `/messages/${id}`;
    return `/marketing`;
  };
  const detail = (type: string, id: string) => {
    if (type === "QUOTE") { const q = qs.find((x) => x.id === id); return q && <>{q.title} · <b className="num">{money(q.total, q.currency)}</b> · {t("profit")}: <span className="num">{money(Number(q.subtotal) - Number(q.discount) - Number(q.costTotal), q.currency)}</span></>; }
    if (type === "INVOICE") { const i = invs.find((x) => x.id === id); return i && <><b className="num">{money(i.total, i.currency)}</b></>; }
    if (type === "MESSAGE") { const m = msgs.find((x) => x.id === id); return m && <><span dir="ltr">{m.toAddress}</span> · {e("purpose", m.purpose)}<pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-50 p-3 text-xs text-ink-700">{m.body}</pre></>; }
    const ct = cont.find((x) => x.id === id); return ct && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-50 p-3 text-xs text-ink-700">{ct.body}</pre>;
  };
  return (
    <>
      <PageHeader title={t("approvals")} subtitle={c.locale === "ar" ? "لا يصل أي عرض سعر أو فاتورة أو رسالة مالية أو مستند للعميل قبل اعتماده هنا." : "No quote, invoice, financial message or document reaches a customer before it is approved here."} />
      <Flash {...c.flash} />
      {rows.length === 0 ? <Empty>{t("empty")}</Empty> : (
        <div className="space-y-3">
          {rows.map(({ a, requester }) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-start gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="amber">{e("approvalEntity", a.entityType)}</Badge>
                    <Link href={link(a.entityType, a.entityId)} className="font-medium hover:underline">{a.title}</Link>
                  </div>
                  <div className="mt-1 text-xs text-ink-500">{t("requestedBy")}: {requester ?? "—"} · {dateTime(a.createdAt)}</div>
                  <div className="mt-2 text-sm text-ink-700">{detail(a.entityType, a.entityId)}</div>
                </div>
                <div className="flex flex-col gap-2">
                  <ActionForm action={approvalAction} hidden={{ entityType: a.entityType, entityId: a.entityId, op: "approve" }} label={t("approve")}>
                    <Input name="comment" placeholder={t("comment")} className="w-48" />
                  </ActionForm>
                  <ActionForm action={approvalAction} hidden={{ entityType: a.entityType, entityId: a.entityId, op: "reject" }} label={t("reject")} variant="danger" size="sm" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
