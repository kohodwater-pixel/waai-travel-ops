import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { listCustomers } from "@/server/crm";
import { Card, Field, Flash, Input, PageHeader, Select, Textarea, SubmitButton, btnClass, LinkButton } from "@/components/ui";
import { createRequestAction } from "@/app/actions";

const SERVICES = ["FLIGHT", "HOTEL", "VISA", "TRANSPORT", "TOUR", "INSURANCE", "OTHER"];

export default async function NewRequest({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const c = await pageCtx("requests:write", sp);
  const { t, e, user } = c;
  const customers = await listCustomers(user, { limit: 500 });
  const users = await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true)).orderBy(asc(schema.users.name));
  return (
    <>
      <PageHeader title={t("newRequest")} actions={<LinkButton href="/customers/new" variant="secondary">{t("newCustomer")}</LinkButton>} />
      <Flash {...c.flash} />
      <Card>
        <form action={createRequestAction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("customer") + " *"} className="sm:col-span-2"><Select name="customerId" required defaultValue={c.one("customerId") ?? ""} placeholder="—" options={customers.map((x) => ({ value: x.id, label: `${x.fullName} (${x.code})` }))} /></Field>
          <Field label={t("assignee")}><Select name="assigneeId" defaultValue={user.id} options={users.map((u) => ({ value: u.id, label: u.name }))} /></Field>
          <Field label={t("priority")}><Select name="priority" defaultValue="NORMAL" options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: e("priority", p) }))} /></Field>
          <Field label={t("title") + " *"} className="sm:col-span-2 lg:col-span-4"><Input name="title" required placeholder={c.locale === "ar" ? "مثال: عمرة عائلية 5 أشخاص – يناير" : "e.g. Family Umrah, 5 pax – January"} /></Field>
          <Field label={c.locale === "ar" ? "نص طلب العميل كما وصل" : "Customer request as received"} className="sm:col-span-2 lg:col-span-4" hint={c.locale === "ar" ? "يقرأه مساعد تحليل الطلبات ويستخرج الوجهة والتواريخ والخدمات والبيانات الناقصة." : "The Request Analyst reads this and extracts destination, dates, services and missing data."}>
            <Textarea name="description" rows={4} />
          </Field>
          <Field label={t("destination")}><Input name="destination" /></Field>
          <Field label={t("departureDate")}><Input name="departureDate" type="date" /></Field>
          <Field label={t("returnDate")}><Input name="returnDate" type="date" /></Field>
          <Field label={t("source")}><Input name="source" placeholder="WhatsApp / Instagram / …" /></Field>
          <Field label={t("adults")}><Input name="adults" type="number" min={0} defaultValue={1} /></Field>
          <Field label={t("children")}><Input name="children" type="number" min={0} defaultValue={0} /></Field>
          <Field label={t("infants")}><Input name="infants" type="number" min={0} defaultValue={0} /></Field>
          <Field label={t("budget")}><div className="flex gap-2"><Input name="budget" type="number" min={0} step="0.01" /><Select name="currency" options={["SAR", "EUR", "USD"].map((x) => ({ value: x, label: x }))} className="w-24" /></div></Field>
          <fieldset className="sm:col-span-2 lg:col-span-4">
            <legend className="mb-1 text-xs font-medium text-ink-600">{t("services")}</legend>
            <div className="flex flex-wrap gap-2">
              {SERVICES.map((s) => (
                <label key={s} className="flex items-center gap-1.5 rounded-xl border border-ink-200 px-3 py-1.5 text-sm has-[:checked]:border-ink-900 has-[:checked]:bg-ink-900 has-[:checked]:text-white">
                  <input type="checkbox" name="services" value={s} className="sr-only" />{e("bookingType", s)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="sm:col-span-2 lg:col-span-4"><SubmitButton className={btnClass("primary")}>{t("create")}</SubmitButton></div>
        </form>
      </Card>
    </>
  );
}
