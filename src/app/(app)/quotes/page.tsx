import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listQuotes } from "@/server/quotes";
import { Badge, Card, Flash, PageHeader, Select, Table, Td, toneFor, btnClass } from "@/components/ui";

export default async function QuotesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("quotes:read", await searchParams);
  const { t, e, date, money } = c;
  const status = c.one("status");
  const rows = await listQuotes(c.user, { status });
  return (
    <>
      <PageHeader title={t("quotes")} />
      <Flash {...c.flash} />
      <Card pad={false}>
        <form className="flex gap-2 border-b border-ink-100 p-4">
          <Select name="status" defaultValue={status ?? ""} placeholder={t("all")} options={["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"].map((s) => ({ value: s, label: e("quoteStatus", s) }))} className="max-w-xs" />
          <button className={btnClass("secondary")}>{t("filter")}</button>
        </form>
        <Table head={[t("code"), t("title"), t("customer"), t("request"), t("total"), t("profit"), t("validUntil"), t("status")]} empty={t("empty")}>
          {rows.map(({ q, customerName, requestCode }) => (
            <tr key={q.id} className="hover:bg-ink-50">
              <Td className="num text-xs">{q.code} v{q.version}</Td>
              <Td><Link href={`/quotes/${q.id}`} className="font-medium hover:underline">{q.title}</Link></Td>
              <Td>{customerName}</Td>
              <Td><Link href={`/requests/${q.requestId}`} className="num text-xs text-sky-700 hover:underline">{requestCode}</Link></Td>
              <Td className="num">{money(q.total, q.currency)}</Td>
              <Td className="num text-emerald-700">{money(Number(q.subtotal) - Number(q.discount) - Number(q.costTotal), q.currency)}</Td>
              <Td className={q.validUntil && new Date(q.validUntil) < new Date() ? "text-brand-600" : ""}>{date(q.validUntil)}</Td>
              <Td><Badge tone={toneFor(q.status)}>{e("quoteStatus", q.status)}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
