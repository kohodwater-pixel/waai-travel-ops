import { notFound } from "next/navigation";
import { pageCtx } from "@/lib/page";
import { getInvoice } from "@/server/finance";
import { PrintButton } from "@/components/print-button";

/** Printable invoice — use the browser's "Save as PDF". Draft invoices are watermarked. */
export default async function PrintInvoice({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await pageCtx("finance:read");
  const { money, date, locale, e } = c;
  const inv = await getInvoice(c.user, id).catch(() => notFound());
  const ar = locale === "ar";
  const draft = !["ISSUED", "PARTIALLY_PAID", "PAID"].includes(inv.status);
  return (
    <div className="mx-auto max-w-3xl bg-white p-10 shadow-sm print:p-0 print:shadow-none">
      <div className="no-print mb-6 flex justify-end"><PrintButton label={ar ? "طباعة / حفظ PDF" : "Print / Save PDF"} /></div>
      {draft && <div className="mb-4 rounded-lg bg-amber-50 p-2 text-center text-sm font-semibold text-amber-700">{ar ? "مسودة — غير معتمدة" : "DRAFT — not approved"}</div>}
      <div className="flex items-start justify-between border-b-2 border-brand-600 pb-4">
        <div><div className="text-2xl font-bold">Waai <span className="text-brand-600">Travel</span></div><div className="text-xs text-ink-500">+966 55 279 3911 · +966 56 006 6080</div></div>
        <div className="text-end"><div className="text-xl font-semibold">{ar ? "فاتورة" : "Invoice"}</div><div className="num text-sm">{inv.number}</div><div className="text-xs text-ink-500">{e("invoiceStatus", inv.status)}</div></div>
      </div>
      <div className="my-6 grid grid-cols-2 gap-4 text-sm">
        <div><div className="text-xs text-ink-500">{ar ? "العميل" : "Bill to"}</div><div className="font-medium">{inv.customer.fullName}</div><div className="num text-xs">{inv.customer.code}</div></div>
        <div className="text-end"><div className="text-xs text-ink-500">{ar ? "تاريخ الإصدار" : "Issue date"}: {date(inv.issueDate)}</div><div className="text-xs text-ink-500">{ar ? "الاستحقاق" : "Due"}: {date(inv.dueDate)}</div></div>
      </div>
      <table className="w-full text-sm">
        <thead><tr className="border-b border-ink-200 text-xs text-ink-500"><th className="py-2 text-start">{ar ? "البيان" : "Description"}</th><th className="text-start">{ar ? "الكمية" : "Qty"}</th><th className="text-start">{ar ? "السعر" : "Price"}</th><th className="text-end">{ar ? "المبلغ" : "Amount"}</th></tr></thead>
        <tbody>{inv.items.sort((a, b) => a.sortOrder - b.sortOrder).map((i) => <tr key={i.id} className="border-b border-ink-100"><td className="py-2">{i.description}</td><td className="num">{Number(i.quantity)}</td><td className="num">{money(i.unitPrice, inv.currency)}</td><td className="num text-end">{money(Number(i.quantity) * Number(i.unitPrice), inv.currency)}</td></tr>)}</tbody>
      </table>
      <div className="ms-auto mt-6 w-64 space-y-1 text-sm">
        <div className="flex justify-between"><span>{ar ? "المجموع" : "Subtotal"}</span><span className="num">{money(inv.subtotal, inv.currency)}</span></div>
        <div className="flex justify-between"><span>{ar ? "ضريبة القيمة المضافة" : "VAT"}</span><span className="num">{money(inv.vatAmount, inv.currency)}</span></div>
        <div className="flex justify-between border-t border-ink-300 pt-1 font-bold"><span>{ar ? "الإجمالي" : "Total"}</span><span className="num">{money(inv.total, inv.currency)}</span></div>
        <div className="flex justify-between text-emerald-700"><span>{ar ? "المدفوع" : "Paid"}</span><span className="num">{money(inv.amountPaid, inv.currency)}</span></div>
        <div className="flex justify-between font-semibold text-brand-700"><span>{ar ? "المتبقي" : "Balance due"}</span><span className="num">{money(Number(inv.total) - Number(inv.amountPaid), inv.currency)}</span></div>
      </div>
      {inv.notes && <p className="mt-8 whitespace-pre-wrap text-xs text-ink-500">{inv.notes}</p>}
    </div>
  );
}
