import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx, type SP } from "@/lib/page";
import { getBooking } from "@/server/operations";
import { listSuppliers } from "@/server/procurement";
import { AppError } from "@/server/context";
import { SERVICES } from "@/lib/workflow";
import { ActionForm, Badge, Card, Field, Flash, Input, PageHeader, Select, SubmitButton, Textarea, btnClass, toneFor } from "@/components/ui";
import { bookingStatusAction, updateBookingAction } from "@/app/actions";

/** datetime-local value in Riyadh time */
function local(d: Date | null | undefined) {
  if (!d) return "";
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

export default async function BookingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const c = await pageCtx("bookings:read", await searchParams);
  const { t, e, allow, user } = c;
  let b;
  try { b = await getBooking(user, id); } catch (err) { if (err instanceof AppError) notFound(); throw err; }
  const suppliers = await listSuppliers(user).catch(() => []);
  const back = `/bookings/${id}`;
  const canEdit = allow("bookings:write");
  return (
    <>
      <PageHeader title={b.title} subtitle={<span className="num">{b.code} · <Link className="underline" href={`/requests/${b.requestId}`}>{t("request")}</Link></span>}
        actions={<Badge tone={toneFor(b.status)}>{e("bookingStatus", b.status)}</Badge>} />
      <Flash {...c.flash} />
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" title={t("edit")}>
          <form action={updateBookingAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
            <input type="hidden" name="currency" value={b.currency} />
            <Field label={t("type")}><Select name="type" defaultValue={b.type} options={SERVICES.map((s) => ({ value: s, label: e("bookingType", s) }))} /></Field>
            <Field label={t("supplier")}><Select name="supplierId" defaultValue={b.supplierId ?? ""} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} placeholder="—" /></Field>
            <Field label={t("title")} className="sm:col-span-2"><Input name="title" required defaultValue={b.title} /></Field>
            <Field label={t("serviceDate")}><Input name="serviceDate" type="datetime-local" defaultValue={local(b.serviceDate)} /></Field>
            <Field label={t("serviceEndDate")}><Input name="serviceEndDate" type="datetime-local" defaultValue={local(b.serviceEndDate)} /></Field>
            <Field label={t("pax")}><Input name="pax" type="number" min={1} defaultValue={b.pax} /></Field>
            <Field label={t("reference")}><Input name="reference" dir="ltr" defaultValue={b.reference ?? ""} /></Field>
            <Field label={t("cost")}><Input name="cost" type="number" step="0.01" defaultValue={Number(b.cost)} /></Field>
            <Field label={t("sellPrice")}><Input name="sellPrice" type="number" step="0.01" defaultValue={Number(b.sellPrice)} /></Field>
            <Field label={t("details")} className="sm:col-span-2"><Textarea name="details" rows={8} defaultValue={b.details ?? ""} /></Field>
            {canEdit && <div className="sm:col-span-2"><SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton></div>}
          </form>
        </Card>
        <Card title={t("status")}>
          {canEdit && b.status !== "CANCELLED" ? (
            <ActionForm action={bookingStatusAction} hidden={{ id, back }} label={t("save")} variant="secondary">
              <Select name="status" defaultValue={b.status} options={["PENDING", "ON_HOLD", "CONFIRMED", "TICKETED", "CANCELLED"].map((s) => ({ value: s, label: e("bookingStatus", s) }))} />
              <Input name="reference" defaultValue={b.reference ?? ""} placeholder="PNR" dir="ltr" />
            </ActionForm>
          ) : <Badge tone={toneFor(b.status)}>{e("bookingStatus", b.status)}</Badge>}
        </Card>
      </div>
    </>
  );
}
