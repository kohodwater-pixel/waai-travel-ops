import { pageCtx, type SP } from "@/lib/page";
import { Card, Flash, PageHeader } from "@/components/ui";
import { CustomerForm } from "@/components/customer-form";
import { createCustomerAction } from "@/app/actions";

export default async function NewCustomer({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("customers:write", await searchParams);
  return (
    <>
      <PageHeader title={c.t("newCustomer")} />
      <Flash {...c.flash} />
      <Card><CustomerForm action={createCustomerAction} t={c.t} locale={c.locale} /></Card>
    </>
  );
}
