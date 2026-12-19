import type { DictKey } from "@/lib/i18n";
import { SERVICES } from "@/lib/workflow";
import { Field, Input, Select, Textarea, SubmitButton, btnClass } from "./ui";
import { ItemsEditor, type EditorItem } from "./items-editor";

export function QuoteForm({ action, t, e, hidden, initial }: {
  action: (fd: FormData) => Promise<void>; t: (k: DictKey) => string; e: (g: string, v: string) => string; hidden: Record<string, string>;
  initial: { title: string; currency: string; discount: string; vatRate: string; validUntil: string | null; terms: string | null; notesForCustomer: string | null; items: EditorItem[] };
}) {
  return (
    <form action={action} className="space-y-5">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label={t("title") + " *"} className="sm:col-span-2"><Input name="title" required defaultValue={initial.title} /></Field>
        <Field label={t("currency")}><Select name="currency" defaultValue={initial.currency} options={["SAR", "EUR", "USD"].map((c) => ({ value: c, label: c }))} /></Field>
        <Field label={t("validUntil")}><Input name="validUntil" type="date" defaultValue={initial.validUntil ?? ""} /></Field>
      </div>
      <ItemsEditor initial={initial.items} withCost vatRateDefault={Number(initial.vatRate)} discountDefault={Number(initial.discount)} currency={initial.currency}
        types={SERVICES.map((s) => ({ value: s, label: e("bookingType", s) }))}
        labels={{ type: t("type"), description: t("description"), quantity: t("quantity"), unitPrice: t("unitPrice"), unitCost: t("unitCost"), add: t("add"), subtotal: t("subtotal"), vat: t("vat"), total: t("total"), discount: t("discount"), vatRate: t("vatRate"), profit: t("profit") }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("terms")}><Textarea name="terms" defaultValue={initial.terms ?? ""} /></Field>
        <Field label={t("notes")}><Textarea name="notesForCustomer" defaultValue={initial.notesForCustomer ?? ""} /></Field>
      </div>
      <SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
    </form>
  );
}
