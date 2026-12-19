import { pageCtx, type SP } from "@/lib/page";
import { listCustomers } from "@/server/crm";
import { Card, Field, Flash, Input, PageHeader, Select, Textarea, SubmitButton, btnClass } from "@/components/ui";
import { ItemsEditor } from "@/components/items-editor";
import { createInvoiceAction } from "@/app/actions";

export default async function NewInvoice({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("invoices:write", await searchParams);
  const { t } = c;
  const customers = await listCustomers(c.user, { limit: 500 });
  return (
    <>
      <PageHeader title={t("newInvoice")} />
      <Flash {...c.flash} />
      <Card>
        <form action={createInvoiceAction} className="space-y-5">
          <input type="hidden" name="back" value="/finance/invoices/new" />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("customer") + " *"}><Select name="customerId" required placeholder="—" defaultValue={c.one("customerId") ?? ""} options={customers.map((x) => ({ value: x.id, label: `${x.fullName} (${x.code})` }))} /></Field>
            <Field label={t("currency")}><Select name="currency" options={["SAR", "EUR", "USD"].map((x) => ({ value: x, label: x }))} /></Field>
            <Field label={t("dueDate")}><Input name="dueDate" type="date" /></Field>
          </div>
          <ItemsEditor initial={[]} withCost={false} labels={{ type: t("type"), description: t("description"), quantity: t("quantity"), unitPrice: t("unitPrice"), unitCost: t("unitCost"), add: t("add"), subtotal: t("subtotal"), vat: t("vat"), total: t("total"), discount: t("discount"), vatRate: t("vatRate"), profit: t("profit") }} />
          <Field label={t("notes")}><Textarea name="notes" /></Field>
          <SubmitButton className={btnClass("primary")}>{t("create")}</SubmitButton>
        </form>
      </Card>
    </>
  );
}
