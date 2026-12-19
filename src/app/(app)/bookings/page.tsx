import Link from "next/link";
import { pageCtx, type SP } from "@/lib/page";
import { listBookings } from "@/server/operations";
import { ActionForm, Badge, Card, Flash, PageHeader, Select, Table, Td, toneFor, btnClass } from "@/components/ui";
import { dispatchAction } from "@/app/actions";

export default async function BookingsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("bookings:read", await searchParams);
  const { t, e, dateTime, money, allow } = c;
  const status = c.one("status");
  const range = c.one("range") ?? "upcoming";
  const from = range === "upcoming" ? new Date(Date.now() - 86400000) : undefined;
  const rows = await listBookings(c.user, { status, from });
  const soon = (d: Date | null) => d && d.getTime() - Date.now() < 7 * 86400000;
  return (
    <>
      <PageHeader title={t("bookings")} actions={allow("tasks:assign") && <ActionForm action={dispatchAction} label={t("dispatch")} variant="secondary" />} />
      <Flash {...c.flash} />
      <Card pad={false}>
        <form className="flex flex-wrap gap-2 border-b border-ink-100 p-4">
          <Select name="status" defaultValue={status ?? ""} placeholder={t("all")} options={["PENDING", "ON_HOLD", "CONFIRMED", "TICKETED", "CANCELLED"].map((s) => ({ value: s, label: e("bookingStatus", s) }))} className="max-w-[12rem]" />
          <Select name="range" defaultValue={range} options={[{ value: "upcoming", label: c.locale === "ar" ? "القادمة" : "Upcoming" }, { value: "all", label: t("all") }]} className="max-w-[10rem]" />
          <button className={btnClass("secondary")}>{t("filter")}</button>
        </form>
        <Table head={[t("serviceDate"), t("code"), t("type"), t("title"), t("customer"), t("supplier"), t("reference"), t("sellPrice"), t("status")]} empty={t("empty")}>
          {rows.map(({ b, customerName, requestCode, supplierName }) => (
            <tr key={b.id} className="hover:bg-ink-50">
              <Td className={`whitespace-nowrap text-xs ${["PENDING", "ON_HOLD"].includes(b.status) && soon(b.serviceDate) ? "font-semibold text-brand-600" : ""}`}>{dateTime(b.serviceDate)}</Td>
              <Td className="num text-xs">{b.requestId ? <Link href={`/requests/${b.requestId}`} className="text-sky-700 hover:underline">{b.code}</Link> : b.code}<div className="text-ink-400">{requestCode}</div></Td>
              <Td>{e("bookingType", b.type)}</Td><Td className="max-w-xs truncate">{b.title}</Td>
              <Td><Link href={`/customers/${b.customerId}`} className="hover:underline">{customerName}</Link></Td>
              <Td className="text-xs">{supplierName ?? "—"}</Td><Td className="num text-xs">{b.reference ?? "—"}</Td>
              <Td className="num">{money(b.sellPrice, b.currency)}</Td>
              <Td><Badge tone={toneFor(b.status)}>{e("bookingStatus", b.status)}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
