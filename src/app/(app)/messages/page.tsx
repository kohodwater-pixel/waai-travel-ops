import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listMessages } from "@/server/messages";
import { Badge, Card, Flash, PageHeader, Select, Table, Td, toneFor, btnClass } from "@/components/ui";

export default async function MessagesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("messages:write", await searchParams);
  const { t, e, dateTime } = c;
  const status = c.one("status");
  const rows = await listMessages(c.user, status);
  return (
    <>
      <PageHeader title={t("outbox")} subtitle={c.locale === "ar" ? "كل رسالة للعميل تمر بالموافقة قبل الإرسال." : "Every customer message is approved before sending."} />
      <Flash {...c.flash} />
      <Card pad={false}>
        <form className="flex gap-2 border-b border-ink-100 p-4">
          <Select name="status" defaultValue={status ?? ""} placeholder={t("all")} options={["DRAFT", "PENDING_APPROVAL", "SENT", "FAILED", "REJECTED"].map((s) => ({ value: s, label: e("messageStatus", s) }))} className="max-w-xs" />
          <button className={btnClass("secondary")}>{t("filter")}</button>
        </form>
        <Table head={[t("date"), t("channel"), t("customer"), t("subject"), t("type"), t("status")]} empty={t("empty")}>
          {rows.map(({ m, customerName }) => (
            <tr key={m.id} className="hover:bg-ink-50">
              <Td className="text-xs">{dateTime(m.createdAt)}</Td><Td>{m.channel}</Td><Td>{customerName}</Td>
              <Td><Link href={`/messages/${m.id}`} className="font-medium hover:underline">{m.subject ?? "—"}</Link></Td>
              <Td><Badge tone={m.financial ? "amber" : "gray"}>{e("purpose", m.purpose)}</Badge></Td>
              <Td><Badge tone={toneFor(m.status)}>{e("messageStatus", m.status)}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
