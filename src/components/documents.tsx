import type { schema } from "@/db";
import { ActionForm, Badge, Empty, Input, Select, SubmitButton, btnClass } from "./ui";
import { publishDocumentAction, uploadDocumentAction } from "@/app/actions";
import type { DictKey } from "@/lib/i18n";

type Doc = typeof schema.documents.$inferSelect;
type T = (k: DictKey) => string;
type E = (g: string, v: string | null | undefined) => string;
const DOC_TYPES = ["E_TICKET", "HOTEL_VOUCHER", "VISA", "PASSPORT", "ITINERARY", "RECEIPT", "INVOICE", "OTHER"];

export function DocumentList({ docs, t, e, date, back, canPublish }: { docs: Doc[]; t: T; e: E; date: (d: Date) => string; back: string; canPublish: boolean }) {
  if (!docs.length) return <Empty>{t("empty")}</Empty>;
  return (
    <ul className="divide-y divide-ink-100">
      {docs.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5">
          <Badge tone="sand">{e("docType", d.type)}</Badge>
          <a href={`/api/documents/${d.id}`} target="_blank" className="min-w-0 flex-1 truncate text-sm font-medium text-sky-700 hover:underline">{d.fileName}</a>
          <span className="text-xs text-ink-400">{date(d.createdAt)}</span>
          {d.visibleToCustomer ? <Badge tone="green">{t("visibleToCustomer")}</Badge> : null}
          {canPublish && <ActionForm action={publishDocumentAction} hidden={{ id: d.id, visible: d.visibleToCustomer ? "0" : "1", back }} label={d.visibleToCustomer ? t("unpublish") : t("publish")} variant="ghost" size="sm" />}
        </li>
      ))}
    </ul>
  );
}

export function UploadForm({ t, e, customerId, requestId, bookings, back }: { t: T; e: E; customerId?: string; requestId?: string; bookings?: { id: string; code: string; title: string }[]; back: string }) {
  return (
    <form action={uploadDocumentAction} className="grid gap-2 sm:grid-cols-4">
      {customerId && <input type="hidden" name="customerId" value={customerId} />}
      {requestId && <input type="hidden" name="requestId" value={requestId} />}
      <input type="hidden" name="back" value={back} />
      <Select name="type" options={DOC_TYPES.map((d) => ({ value: d, label: e("docType", d) }))} />
      {bookings && <Select name="bookingId" options={bookings.map((b) => ({ value: b.id, label: `${b.code} ${b.title}` }))} placeholder={`${t("booking")} —`} />}
      <Input type="file" name="file" multiple required accept="application/pdf,image/*" className={bookings ? "" : "sm:col-span-2"} />
      <SubmitButton className={btnClass("secondary")}>{t("upload")}</SubmitButton>
    </form>
  );
}
