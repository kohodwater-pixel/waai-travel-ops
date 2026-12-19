import { pageCtx, type SP } from "@/lib/page";
import { listIntegrations, INTEGRATIONS } from "@/server/integrations";
import { ActionForm, Badge, Card, Field, Flash, Input, PageHeader, SubmitButton, btnClass } from "@/components/ui";
import { saveIntegrationAction, testIntegrationAction } from "@/app/actions";

const TITLES: Record<string, { ar: string; en: string; help: { ar: string; en: string } }> = {
  EMAIL_SMTP: { ar: "البريد الإلكتروني (SMTP)", en: "Email (SMTP)", help: { ar: "يستخدم لإرسال عروض الأسعار والتأكيدات والتذاكر بعد الموافقة. لن يُرسل شيء قبل نجاح اختبار الاتصال.", en: "Used to send approved quotes, confirmations and tickets. Nothing is sent before the connection test succeeds." } },
  WHATSAPP: { ar: "واتساب للأعمال (Cloud API)", en: "WhatsApp Business (Cloud API)", help: { ar: "يتطلب رقم هاتف مسجل في WhatsApp Cloud API ورمز وصول دائم من Meta.", en: "Requires a phone number registered on WhatsApp Cloud API and a permanent Meta access token." } },
  BOOKING_SYSTEM: { ar: "نظام الحجز (اختياري)", en: "Booking system (optional)", help: { ar: "بيانات ربط نظام حجز خارجي. الاختبار يتحقق من الوصول فقط؛ الربط الكامل يحتاج تطويراً حسب مزود الخدمة.", en: "Connection details for an external booking system. The test checks reachability only; full sync needs provider-specific work." } },
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("settings:manage", await searchParams);
  const { t, dateTime, locale, user } = c;
  const rows = await listIntegrations(user);
  return (
    <>
      <PageHeader title={t("settings")} subtitle={t("integrations")} />
      <Flash {...c.flash} />
      <div className="space-y-6">
        {rows.map((r) => (
          <Card key={r.key} title={<span className="flex items-center gap-2">{TITLES[r.key][locale]}
            {r.lastTestOk === true && r.enabled ? <Badge tone="green">{t("working")}</Badge> : r.lastTestOk === false ? <Badge tone="red">{t("failed")}</Badge> : <Badge>{t("notTested")}</Badge>}</span>}
            actions={<ActionForm action={testIntegrationAction} hidden={{ key: r.key, back: "/admin/settings" }} label={t("test")} variant="secondary" size="sm" />}>
            <p className="mb-4 text-sm text-ink-500">{TITLES[r.key].help[locale]}</p>
            <form action={saveIntegrationAction} className="grid gap-3 sm:grid-cols-3">
              <input type="hidden" name="key" value={r.key} /><input type="hidden" name="back" value="/admin/settings" />
              {INTEGRATIONS[r.key].fields.map((f) => (
                <Field key={f} label={f}><Input name={f} defaultValue={r.config[f] ?? ""} dir="ltr" type={(INTEGRATIONS[r.key].secret as readonly string[]).includes(f) ? "password" : "text"} placeholder={f === "secure" ? "true / false" : f === "apiVersion" ? "v21.0" : ""} /></Field>
              ))}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={r.enabled} />{t("enabled")}</label>
              <div className="sm:col-span-3 flex items-center gap-3"><SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton>
                {r.lastTestAt && <span className="text-xs text-ink-500">{t("lastTest")}: {dateTime(r.lastTestAt)} — <span dir="ltr">{r.lastTestMessage}</span></span>}</div>
            </form>
          </Card>
        ))}
        <Card title={locale === "ar" ? "التنبيهات الدورية" : "Scheduled alerts"}>
          <p className="text-sm text-ink-600">{locale === "ar" ? "اضبط مهمة مجدولة (Cron) على الخادم تستدعي الرابط التالي كل 30 دقيقة لتوليد التنبيهات:" : "Configure a server cron to call this URL every 30 minutes to generate alerts:"}</p>
          <code dir="ltr" className="mt-2 block rounded-lg bg-ink-50 p-3 text-xs">GET {process.env.APP_URL ?? ""}/api/cron/alerts?key=CRON_SECRET</code>
        </Card>
      </div>
    </>
  );
}
