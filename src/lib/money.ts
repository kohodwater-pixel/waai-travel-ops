/** Money helpers working in integer halalas/cents to avoid float drift. */
export const toCents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);

export function fmtMoney(v: string | number | null | undefined, currency = "SAR", locale: "ar" | "en" = "ar") {
  const n = Number(v ?? 0);
  return new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", {
    style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(n);
}

export type Line = { quantity: string | number; unitPrice: string | number; unitCost?: string | number };

export function computeTotals(lines: Line[], discount: string | number = 0, vatRate: string | number = 15) {
  const subtotal = lines.reduce((s, l) => s + Math.round(Number(l.quantity) * toCents(l.unitPrice)), 0);
  const cost = lines.reduce((s, l) => s + Math.round(Number(l.quantity) * toCents(l.unitCost ?? 0)), 0);
  const taxable = Math.max(0, subtotal - toCents(discount));
  const vat = Math.round((taxable * Number(vatRate)) / 100);
  return {
    subtotal: fromCents(subtotal),
    vatAmount: fromCents(vat),
    total: fromCents(taxable + vat),
    costTotal: fromCents(cost),
  };
}
