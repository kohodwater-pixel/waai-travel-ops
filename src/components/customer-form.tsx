import type { schema } from "@/db";
import { Field, Input, Select, SubmitButton, btnClass } from "./ui";
import type { DictKey } from "@/lib/i18n";

type C = typeof schema.customers.$inferSelect;
export function CustomerForm({ action, t, customer, users, locale }: {
  action: (fd: FormData) => Promise<void>; t: (k: DictKey) => string; customer?: C | null;
  users?: { id: string; name: string }[]; locale: "ar" | "en";
}) {
  const v = customer;
  const types = [{ value: "INDIVIDUAL", label: locale === "ar" ? "فرد" : "Individual" }, { value: "COMPANY", label: locale === "ar" ? "شركة" : "Company" }, { value: "GROUP", label: locale === "ar" ? "مجموعة" : "Group" }];
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {v && <input type="hidden" name="id" value={v.id} />}
      <Field label={t("name") + " *"} className="sm:col-span-2"><Input name="fullName" required defaultValue={v?.fullName} /></Field>
      <Field label={t("type")}><Select name="type" options={types} defaultValue={v?.type ?? "INDIVIDUAL"} /></Field>
      <Field label={t("phone")}><Input name="phone" defaultValue={v?.phone ?? ""} dir="ltr" /></Field>
      <Field label={t("whatsapp")}><Input name="whatsapp" defaultValue={v?.whatsapp ?? ""} dir="ltr" /></Field>
      <Field label={t("email")}><Input name="email" type="email" defaultValue={v?.email ?? ""} dir="ltr" /></Field>
      <Field label={t("nationality")}><Input name="nationality" defaultValue={v?.nationality ?? ""} /></Field>
      <Field label={t("city")}><Input name="city" defaultValue={v?.city ?? ""} /></Field>
      <Field label={t("source")}><Input name="source" defaultValue={v?.source ?? ""} placeholder="WhatsApp / Instagram / …" /></Field>
      <Field label={t("passport")}><Input name="passportNumber" defaultValue={v?.passportNumber ?? ""} dir="ltr" /></Field>
      <Field label={t("passportExpiry")}><Input name="passportExpiry" type="date" defaultValue={v?.passportExpiry ?? ""} /></Field>
      <Field label={t("tags")} hint="VIP, Umrah, …"><Input name="tags" defaultValue={v?.tags.join(", ") ?? ""} /></Field>
      {users && <Field label={t("owner")}><Select name="ownerId" options={users.map((u) => ({ value: u.id, label: u.name }))} defaultValue={v?.ownerId ?? ""} placeholder="—" /></Field>}
      <div className="sm:col-span-2 lg:col-span-3"><SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton></div>
    </form>
  );
}
