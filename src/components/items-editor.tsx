"use client";
import { useMemo, useState } from "react";

export type EditorItem = { type?: string; description: string; quantity: string; unitPrice: string; unitCost?: string; supplierOfferId?: string | null };

const cls = "w-full rounded-lg border border-ink-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-ink-400";

/** Editable line items with live totals. Posts arrays: itemType[], itemDescription[], itemQuantity[], itemUnitPrice[], itemUnitCost[], itemOfferId[]. */
export function ItemsEditor({ initial, withCost, types, labels, vatRateDefault = 15, discountDefault = 0, currency = "SAR" }: {
  initial: EditorItem[]; withCost: boolean; types?: { value: string; label: string }[];
  labels: Record<"description" | "quantity" | "unitPrice" | "unitCost" | "add" | "subtotal" | "vat" | "total" | "discount" | "vatRate" | "profit" | "type", string>;
  vatRateDefault?: number; discountDefault?: number; currency?: string;
}) {
  const [items, setItems] = useState<EditorItem[]>(initial.length ? initial : [{ type: "OTHER", description: "", quantity: "1", unitPrice: "0", unitCost: "0" }]);
  const [vat, setVat] = useState(String(vatRateDefault));
  const [discount, setDiscount] = useState(String(discountDefault));
  const set = (i: number, k: keyof EditorItem, v: string) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const totals = useMemo(() => {
    const c = (v: string | undefined) => Math.round(Number(v || 0) * 100);
    const sub = items.reduce((s, x) => s + Math.round(Number(x.quantity || 0) * c(x.unitPrice)), 0);
    const cost = items.reduce((s, x) => s + Math.round(Number(x.quantity || 0) * c(x.unitCost)), 0);
    const taxable = Math.max(0, sub - c(discount));
    const v = Math.round((taxable * Number(vat || 0)) / 100);
    return { sub: sub / 100, vat: v / 100, total: (taxable + v) / 100, profit: (taxable - cost) / 100 };
  }, [items, vat, discount]);
  const f = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="text-xs text-ink-500">
            {types && <th className="p-1 text-start font-medium">{labels.type}</th>}
            <th className="p-1 text-start font-medium">{labels.description}</th><th className="w-20 p-1 text-start font-medium">{labels.quantity}</th>
            <th className="w-28 p-1 text-start font-medium">{labels.unitPrice}</th>{withCost && <th className="w-28 p-1 text-start font-medium">{labels.unitCost}</th>}<th className="w-8" />
          </tr></thead>
          <tbody>
            {items.map((x, i) => (
              <tr key={i}>
                {types && <td className="p-1"><select name="itemType" value={x.type ?? "OTHER"} onChange={(e) => set(i, "type", e.target.value)} className={cls}>{types.map((tp) => <option key={tp.value} value={tp.value}>{tp.label}</option>)}</select></td>}
                <td className="p-1"><input name="itemDescription" value={x.description} onChange={(e) => set(i, "description", e.target.value)} className={cls} /></td>
                <td className="p-1"><input name="itemQuantity" type="number" step="0.01" min="0" value={x.quantity} onChange={(e) => set(i, "quantity", e.target.value)} className={cls} dir="ltr" /></td>
                <td className="p-1"><input name="itemUnitPrice" type="number" step="0.01" value={x.unitPrice} onChange={(e) => set(i, "unitPrice", e.target.value)} className={cls} dir="ltr" /></td>
                {withCost && <td className="p-1"><input name="itemUnitCost" type="number" step="0.01" min="0" value={x.unitCost ?? "0"} onChange={(e) => set(i, "unitCost", e.target.value)} className={cls} dir="ltr" /></td>}
                <td className="p-1">
                  <input type="hidden" name="itemOfferId" value={x.supplierOfferId ?? ""} />
                  <button type="button" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))} className="rounded-lg px-2 py-1 text-ink-400 hover:bg-brand-50 hover:text-brand-600">×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" onClick={() => setItems((xs) => [...xs, { type: "OTHER", description: "", quantity: "1", unitPrice: "0", unitCost: "0" }])} className="text-sm text-sky-700 hover:underline">＋ {labels.add}</button>
      <div className="ms-auto grid max-w-sm gap-2 rounded-xl bg-ink-50 p-4 text-sm">
        {withCost && <label className="flex items-center justify-between gap-2">{labels.discount}<input name="discount" type="number" step="0.01" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} className={cls + " w-28"} dir="ltr" /></label>}
        <label className="flex items-center justify-between gap-2">{labels.vatRate}<input name="vatRate" type="number" step="0.01" min="0" max="100" value={vat} onChange={(e) => setVat(e.target.value)} className={cls + " w-28"} dir="ltr" /></label>
        <div className="flex justify-between"><span>{labels.subtotal}</span><span className="num">{f(totals.sub)} {currency}</span></div>
        <div className="flex justify-between"><span>{labels.vat}</span><span className="num">{f(totals.vat)} {currency}</span></div>
        <div className="flex justify-between border-t border-ink-200 pt-2 text-base font-semibold"><span>{labels.total}</span><span className="num">{f(totals.total)} {currency}</span></div>
        {withCost && <div className="flex justify-between text-emerald-700"><span>{labels.profit}</span><span className="num">{f(totals.profit)} {currency}</span></div>}
      </div>
    </div>
  );
}
