import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listOffers, listSuppliers } from "@/server/procurement";
import { ActionForm, Badge, Card, Field, Flash, Input, PageHeader, Select, Table, Tabs, Td, Textarea, toneFor, SubmitButton, btnClass } from "@/components/ui";
import { addOfferAction, offerStatusAction, saveSupplierAction } from "@/app/actions";
import { SERVICES } from "@/lib/workflow";

export default async function ProcurementPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("procurement:read", await searchParams);
  const { t, e, date, dateTime, money, allow, user, locale } = c;
  const tab = c.one("tab") ?? "offers";
  const back = `/procurement?tab=${tab}`;
  const [suppliers, offers] = await Promise.all([listSuppliers(user), listOffers(user, { status: c.one("status") })]);
  const tabs = [{ key: "offers", label: t("offers"), count: offers.length }, { key: "suppliers", label: t("suppliers"), count: suppliers.length }].map((x) => ({ ...x, href: `/procurement?tab=${x.key}` }));
  const STYPES = ["AIRLINE", "HOTEL", "TRANSPORT", "VISA_AGENT", "DMC", "OTHER"];
  return (
    <>
      <PageHeader title={t("procurement")} />
      <Flash {...c.flash} />
      <Tabs tabs={tabs} active={tab} />
      {tab === "offers" && (
        <div className="grid gap-6 xl:grid-cols-3">
          <Card pad={false} className="xl:col-span-2">
            <Table head={[t("supplier"), t("type"), t("title"), t("request"), t("serviceDate"), t("cost"), t("validUntil"), t("status"), ""]} empty={t("empty")}>
              {offers.map(({ o, supplierName, requestCode }) => {
                const exp = o.validUntil && o.validUntil.getTime() - Date.now() < 48 * 3600000;
                return (
                  <tr key={o.id}>
                    <Td className="font-medium">{supplierName}</Td><Td>{e("bookingType", o.type)}</Td><Td className="max-w-[14rem] truncate">{o.title}</Td>
                    <Td>{o.requestId ? <Link href={`/requests/${o.requestId}`} className="num text-xs text-sky-700">{requestCode}</Link> : "—"}</Td>
                    <Td className="text-xs">{date(o.serviceDate)}</Td><Td className="num">{money(o.price, o.currency)}</Td>
                    <Td className={`text-xs ${exp && o.status === "ACTIVE" ? "font-semibold text-brand-600" : ""}`}>{dateTime(o.validUntil)}</Td>
                    <Td><Badge tone={toneFor(o.status)}>{e("offerStatus", o.status)}</Badge></Td>
                    <Td>{allow("procurement:write") && o.status === "ACTIVE" && <ActionForm action={offerStatusAction} hidden={{ id: o.id, status: "REJECTED", back }} label={t("reject")} variant="ghost" size="sm" />}</Td>
                  </tr>
                );
              })}
            </Table>
          </Card>
          {allow("procurement:write") && (
            <Card title={t("newOffer")}>
              <form action={addOfferAction} className="space-y-3">
                <input type="hidden" name="back" value={back} />
                <Field label={t("supplier") + " *"}><Select name="supplierId" required placeholder="—" options={suppliers.map((s) => ({ value: s.id, label: s.name }))} /></Field>
                <Field label={t("type")}><Select name="type" options={SERVICES.map((s) => ({ value: s, label: e("bookingType", s) }))} /></Field>
                <Field label={t("title") + " *"}><Input name="title" required /></Field>
                <Field label={t("description")}><Textarea name="details" rows={2} /></Field>
                <div className="grid grid-cols-2 gap-2"><Field label={t("serviceDate")}><Input name="serviceDate" type="date" /></Field><Field label={t("serviceEndDate")}><Input name="serviceEndDate" type="date" /></Field></div>
                <div className="grid grid-cols-3 gap-2"><Field label={t("cost") + " *"} className="col-span-2"><Input name="price" type="number" step="0.01" required dir="ltr" /></Field><Field label={t("currency")}><Select name="currency" options={["SAR", "EUR", "USD"].map((x) => ({ value: x, label: x }))} /></Field></div>
                <Field label={t("validUntil")}><Input name="validUntil" type="datetime-local" /></Field>
                <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
              </form>
            </Card>
          )}
        </div>
      )}
      {tab === "suppliers" && (
        <div className="grid gap-6 xl:grid-cols-3">
          <Card pad={false} className="xl:col-span-2">
            <Table head={[t("name"), t("type"), locale === "ar" ? "جهة الاتصال" : "Contact", t("phone"), t("email"), t("city"), t("status")]} empty={t("empty")}>
              {suppliers.map((s) => (
                <tr key={s.id}><Td className="font-medium">{s.name}</Td><Td>{e("supplierType", s.type)}</Td><Td>{s.contactName ?? "—"}</Td><Td className="num">{s.phone ?? "—"}</Td><Td className="text-xs"><span dir="ltr">{s.email ?? "—"}</span></Td><Td>{s.city ?? "—"}</Td>
                  <Td>{s.active ? <Badge tone="green">{t("active")}</Badge> : <Badge>—</Badge>}</Td></tr>
              ))}
            </Table>
          </Card>
          {allow("procurement:write") && (
            <Card title={t("newSupplier")}>
              <form action={saveSupplierAction} className="space-y-3">
                <input type="hidden" name="back" value={back} />
                <Field label={t("name") + " *"}><Input name="name" required /></Field>
                <Field label={t("type")}><Select name="type" options={STYPES.map((s) => ({ value: s, label: e("supplierType", s) }))} /></Field>
                <Field label={locale === "ar" ? "جهة الاتصال" : "Contact"}><Input name="contactName" /></Field>
                <div className="grid grid-cols-2 gap-2"><Field label={t("phone")}><Input name="phone" dir="ltr" /></Field><Field label={t("city")}><Input name="city" /></Field></div>
                <Field label={t("email")}><Input name="email" type="email" dir="ltr" /></Field>
                <Field label={t("notes")}><Textarea name="notes" rows={2} /></Field>
                <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
              </form>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
