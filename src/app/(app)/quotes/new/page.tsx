import { notFound } from "next/navigation";
import { pageCtx, type SP } from "@/lib/page";
import { getRequestForActor } from "@/server/crm";
import { Card, Flash, PageHeader } from "@/components/ui";
import { QuoteForm } from "@/components/quote-form";
import { createQuoteAction } from "@/app/actions";

export default async function NewQuote({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("quotes:write", await searchParams);
  const requestId = c.one("requestId");
  if (!requestId) notFound();
  const r = await getRequestForActor(c.user, requestId).catch(() => notFound());
  const pax = Math.max(1, r.adults + r.children);
  return (
    <>
      <PageHeader title={c.t("newQuote")} subtitle={`${r.code} · ${r.title}`} />
      <Flash {...c.flash} />
      <Card>
        <QuoteForm action={createQuoteAction} t={c.t} e={c.e} hidden={{ requestId, back: `/quotes/new?requestId=${requestId}` }}
          initial={{ title: `${r.destination ?? r.title} — ${pax}`, currency: r.currency, discount: "0", vatRate: "15", validUntil: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), terms: c.locale === "ar" ? "الأسعار خاضعة للتوفر حتى تأكيد الحجز وسداد الدفعة." : "Prices subject to availability until booking is confirmed and paid.", notesForCustomer: null,
            items: r.services.map((s) => ({ type: s, description: c.e("bookingType", s), quantity: String(s === "HOTEL" || s === "VISA" || s === "FLIGHT" ? pax : 1), unitPrice: "0", unitCost: "0" })) }} />
      </Card>
    </>
  );
}
