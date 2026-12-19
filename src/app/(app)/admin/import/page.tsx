import { redirect } from "next/navigation";
import { pageCtx, type SP } from "@/lib/page";
import { Card, Flash, PageHeader, SubmitButton, Textarea, btnClass } from "@/components/ui";
import { importTripAction } from "@/app/actions";

/** Super Admin tool: import an existing trip (customer, travelers, quote, bookings, invoice, payments) in one step. */
export default async function ImportPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("settings:manage", await searchParams);
  if (c.user.role !== "SUPER_ADMIN") redirect("/forbidden");
  const ar = c.locale === "ar";
  return (
    <>
      <PageHeader title={ar ? "استيراد رحلة قائمة" : "Import an existing trip"}
        subtitle={ar ? "يُدخل العميل والمسافرين والعرض والحجوزات والفاتورة والدفعات دفعة واحدة، عبر نفس قواعد النظام، ويُسجَّل في سجل التدقيق." : "Creates customer, travelers, quote, bookings, invoice and payments at once, through the same rules, fully audited."} />
      <Flash {...c.flash} />
      <Card>
        <form action={importTripAction} className="space-y-4">
          <input type="hidden" name="back" value="/admin/import" />
          <Textarea name="json" rows={18} required dir="ltr" className="font-mono text-xs" placeholder='{"customer": {...}, "travelers": [...], ...}' />
          <SubmitButton className={btnClass("primary")}>{ar ? "استيراد" : "Import"}</SubmitButton>
        </form>
      </Card>
    </>
  );
}
