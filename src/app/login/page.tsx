import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n-server";
import { errorText } from "@/lib/i18n";
import { loginAction, setLocaleAction } from "@/app/actions";
import { Field, Input, SubmitButton, btnClass } from "@/components/ui";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getSessionUser()) redirect("/");
  const { t, locale } = await getI18n();
  const { error } = await searchParams;
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-ink-900 p-12 text-white lg:flex">
        <div className="text-2xl font-bold">Waai <span className="text-brand-500">Travel</span></div>
        <div>
          <p className="text-3xl font-semibold leading-snug">{locale === "ar" ? "كل طلب، كل حجز، كل ريال — في مكان واحد." : "Every request, booking and riyal — in one place."}</p>
          <p className="mt-3 max-w-md text-ink-300">{locale === "ar" ? "منصة تشغيل داخلية تربط المبيعات والعمليات والمالية وخدمة العملاء." : "An internal platform connecting sales, operations, finance and customer service."}</p>
        </div>
        <div className="text-xs text-ink-500">© {new Date().getFullYear()} Waai Travel</div>
        <div className="pointer-events-none absolute -bottom-32 -end-32 h-96 w-96 rounded-full bg-sand-400/10 blur-3xl" />
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden text-2xl font-bold">Waai <span className="text-brand-600">Travel</span></div>
          <h1 className="text-2xl font-semibold">{t("login")}</h1>
          <p className="mt-1 text-sm text-ink-500">{t("appTagline")}</p>
          {error && <div className="mt-5 rounded-xl border border-brand-100 bg-brand-50 px-3 py-2 text-sm text-brand-700">{errorText(error, locale)}</div>}
          <form action={loginAction} className="mt-6 space-y-4">
            <Field label={t("email")}><Input name="email" type="email" required autoComplete="username" dir="ltr" /></Field>
            <Field label={t("password")}><Input name="password" type="password" required autoComplete="current-password" dir="ltr" /></Field>
            <SubmitButton className={btnClass("primary") + " w-full"}>{t("signIn")}</SubmitButton>
          </form>
          <form action={setLocaleAction} className="mt-6 text-center">
            <input type="hidden" name="locale" value={locale === "ar" ? "en" : "ar"} />
            <input type="hidden" name="back" value="/login" />
            <button className="text-sm text-ink-500 hover:text-ink-800">{locale === "ar" ? "English" : "العربية"}</button>
          </form>
        </div>
      </div>
    </div>
  );
}
