import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { listAudit } from "@/server/admin";
import { Badge, Card, Field, Input, PageHeader, Select, Table, Td, btnClass } from "@/components/ui";

export default async function AuditPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("audit:read", await searchParams);
  const { t, dateTime } = c;
  const f = { entityType: c.one("entityType") || undefined, userId: c.one("userId") || undefined, from: c.one("from") || undefined, to: c.one("to") || undefined, q: c.one("q") || undefined };
  const [rows, users] = await Promise.all([listAudit(c.user, f), db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).orderBy(asc(schema.users.name))]);
  const types = ["customer", "request", "quote", "booking", "invoice", "payment", "message", "task", "document", "inquiry", "content", "user", "integration", "supplier", "supplier_offer"];
  return (
    <>
      <PageHeader title={t("audit")} />
      <Card className="mb-6">
        <form className="grid gap-3 sm:grid-cols-6">
          <Field label={t("entity")}><Select name="entityType" defaultValue={f.entityType ?? ""} placeholder={t("all")} options={types.map((x) => ({ value: x, label: x }))} /></Field>
          <Field label={t("user")}><Select name="userId" defaultValue={f.userId ?? ""} placeholder={t("all")} options={users.map((u) => ({ value: u.id, label: u.name }))} /></Field>
          <Field label={t("from")}><Input type="date" name="from" defaultValue={f.from} /></Field>
          <Field label={t("to")}><Input type="date" name="to" defaultValue={f.to} /></Field>
          <Field label={t("search")}><Input name="q" defaultValue={f.q} /></Field>
          <div className="flex items-end"><button className={btnClass("primary")}>{t("filter")}</button></div>
        </form>
      </Card>
      <Card pad={false}>
        <Table head={[t("when"), t("user"), t("action"), t("entity"), t("changes"), "IP"]} empty={t("empty")}>
          {rows.map(({ a, userName }) => (
            <tr key={a.id} className="align-top">
              <Td className="whitespace-nowrap text-xs">{dateTime(a.createdAt)}</Td><Td className="text-sm">{userName ?? a.actorLabel ?? "—"}</Td>
              <Td><Badge tone={a.action.includes("FAIL") || a.action === "REJECT" ? "red" : a.action === "APPROVE" ? "green" : "gray"}>{a.action}</Badge></Td>
              <Td className="text-xs">{a.entityType}<div className="max-w-xs text-ink-500">{a.summary}</div></Td>
              <Td className="max-w-md text-xs text-ink-600">{a.changes ? Object.entries(a.changes).slice(0, 8).map(([k, v]) => <div key={k} className="truncate"><b>{k}</b>: <span className="text-ink-400">{JSON.stringify(v.from)}</span> → {JSON.stringify(v.to)}</div>) : "—"}</Td>
              <Td className="num text-xs text-ink-400">{a.ip ?? ""}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
