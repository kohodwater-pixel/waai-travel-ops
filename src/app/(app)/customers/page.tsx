import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listCustomers } from "@/server/crm";
import { Card, Flash, Input, LinkButton, PageHeader, Table, Td, Badge, btnClass } from "@/components/ui";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const c = await pageCtx("customers:read", sp);
  const { t, date, allow } = c;
  const q = c.one("q") ?? "";
  const rows = await listCustomers(c.user, { q, limit: 200 });
  return (
    <>
      <PageHeader title={t("customers")} actions={allow("customers:write") && <LinkButton href="/customers/new">{t("newCustomer")}</LinkButton>} />
      <Flash {...c.flash} />
      <Card pad={false}>
        <form className="flex gap-2 border-b border-ink-100 p-4">
          <Input name="q" defaultValue={q} placeholder={`${t("name")} / ${t("code")} / ${t("phone")} / ${t("email")} / ${t("passport")}`} />
          <button className={btnClass("secondary")}>{t("search")}</button>
        </form>
        <Table head={[t("code"), t("name"), t("phone"), t("email"), t("city"), t("tags"), t("date")]} empty={t("empty")}>
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-ink-50">
              <Td className="num text-xs text-ink-500">{r.code}</Td>
              <Td><Link href={`/customers/${r.id}`} className="font-medium text-ink-900 hover:underline">{r.fullName}</Link></Td>
              <Td className="num">{r.phone ?? "—"}</Td>
              <Td className="text-ink-600" ><span dir="ltr">{r.email ?? "—"}</span></Td>
              <Td>{r.city ?? "—"}</Td>
              <Td><div className="flex flex-wrap gap-1">{r.tags.map((tg) => <Badge key={tg} tone="sand">{tg}</Badge>)}</div></Td>
              <Td className="text-xs text-ink-500">{date(r.createdAt)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
