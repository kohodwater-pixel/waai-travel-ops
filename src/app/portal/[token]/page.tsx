import { headers } from "next/headers";
import { portalData } from "@/server/admin";
import { getLocale } from "@/lib/i18n-server";
import { makeT } from "@/lib/i18n";
import { fmtMoney } from "@/lib/money";
import { STAGES } from "@/lib/workflow";
import { Badge, toneFor } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "My trips", robots: { index: false } };

/** Public, read-only customer portal reached through a secret per-customer link. */
export default async function Portal({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await headers();
  const locale = await getLocale();
  const { t, e } = makeT(locale);
  const data = await portalData(token);
  const date = (d: string | Date | null) => (d ? new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB", { dateStyle: "medium" }).format(new Date(d)) : "—");
  const money = (v: string | number, c: string) => fmtMoney(v, c, locale);
  return (
    <div className="min-h-screen bg-ink-50">
      <header className="bg-ink-900 px-6 py-5 text-white"><div className="mx-auto max-w-4xl"><div className="text-xl font-bold">Waai <span className="text-brand-500">Travel</span></div><div className="text-xs text-ink-400">{t("customerPortal")}</div></div></header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        {!data ? <div className="rounded-2xl bg-white p-10 text-center text-ink-500">{t("portalInvalid")}</div> : (
          <>
            <div><h1 className="text-2xl font-semibold">{data.customer.name}</h1><div className="text-sm text-ink-500 num">{data.customer.code}</div></div>
            {data.dueCents > 0 && <div className="rounded-2xl border border-brand-100 bg-brand-50 p-4 text-brand-700">{t("amountDue")}: <b className="num">{money(data.dueCents / 100, data.invoices[0]?.currency ?? "SAR")}</b></div>}
            <section className="rounded-2xl bg-white p-5">
              <h2 className="mb-3 font-semibold">{t("yourRequests")}</h2>
              {data.requests.length === 0 ? <p className="text-sm text-ink-400">{t("empty")}</p> : data.requests.map((r) => (
                <div key={r.id} className="border-t border-ink-100 py-3 first:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-medium">{r.title} <span className="text-xs text-ink-400 num">{r.code}</span></div><Badge tone="blue">{e("stage", r.stage)}</Badge></div>
                  <div className="mt-2 flex gap-1">{STAGES.map((s, i) => <div key={s} className={`h-1.5 flex-1 rounded-full ${i <= STAGES.indexOf(r.stage) ? "bg-emerald-500" : "bg-ink-100"}`} />)}</div>
                  <div className="mt-1 text-xs text-ink-500">{r.destination} {r.departureDate && `· ✈ ${date(r.departureDate)}`}{r.returnDate && ` → ${date(r.returnDate)}`}</div>
                </div>
              ))}
            </section>
            <section className="rounded-2xl bg-white p-5">
              <h2 className="mb-3 font-semibold">{t("yourBookings")}</h2>
              {data.bookings.length === 0 ? <p className="text-sm text-ink-400">{t("empty")}</p> : (
                <ul className="divide-y divide-ink-100">{data.bookings.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span><Badge tone="sand">{e("bookingType", b.type)}</Badge> {b.title}</span>
                    <span className="flex items-center gap-2 text-xs text-ink-500">{date(b.serviceDate)}{b.reference && <span className="num">#{b.reference}</span>}<Badge tone={toneFor(b.status)}>{e("bookingStatus", b.status)}</Badge></span>
                  </li>))}</ul>
              )}
            </section>
            <section className="rounded-2xl bg-white p-5">
              <h2 className="mb-3 font-semibold">{t("yourDocuments")}</h2>
              {data.documents.length === 0 ? <p className="text-sm text-ink-400">{t("empty")}</p> : (
                <ul className="divide-y divide-ink-100">{data.documents.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                    <span><Badge tone="sand">{e("docType", d.type)}</Badge> {d.fileName}</span>
                    <a href={`/api/portal/${token}/documents/${d.id}`} className="rounded-lg bg-ink-900 px-3 py-1 text-xs text-white">{t("download")}</a>
                  </li>))}</ul>
              )}
            </section>
            <section className="rounded-2xl bg-white p-5">
              <h2 className="mb-3 font-semibold">{t("yourInvoices")}</h2>
              {data.invoices.length === 0 ? <p className="text-sm text-ink-400">{t("empty")}</p> : (
                <ul className="divide-y divide-ink-100">{data.invoices.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span className="num">{i.number} · {date(i.issueDate)}</span>
                    <span className="flex items-center gap-2"><span className="num">{money(i.amountPaid, i.currency)} / {money(i.total, i.currency)}</span><Badge tone={toneFor(i.status)}>{e("invoiceStatus", i.status)}</Badge></span>
                  </li>))}</ul>
              )}
            </section>
            <p className="text-center text-xs text-ink-400">Waai Travel · +966 55 279 3911</p>
          </>
        )}
      </main>
    </div>
  );
}
