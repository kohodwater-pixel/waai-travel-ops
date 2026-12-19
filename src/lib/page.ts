export const TZ = process.env.APP_TIMEZONE || "Asia/Riyadh";
import "server-only";
import { requireUser } from "./auth";
import { getI18n } from "./i18n-server";
import { errorText } from "./i18n";
import { can, type Permission } from "./rbac";
import { fmtMoney } from "./money";

export type SP = Record<string, string | string[] | undefined>;

/** Common page context: signed-in user (permission-checked), translations, flash message and formatters. */
export async function pageCtx(perm?: Permission, sp?: SP) {
  const user = await requireUser(perm);
  const i = await getI18n();
  const one = (k: string) => { const v = sp?.[k]; return Array.isArray(v) ? v[0] : v; };
  const flash = { ok: one("ok") ? i.t("saved") : null, error: errorText(one("error"), i.locale) };
  const loc = i.locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB";
  const date = (d: Date | string | null | undefined) => (d ? new Intl.DateTimeFormat(loc, { day: "2-digit", month: "short", year: "numeric" }).format(new Date(d)) : "—");
  const dateTime = (d: Date | string | null | undefined) => (d ? new Intl.DateTimeFormat(loc, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(d)) : "—");
  const money = (v: string | number | null | undefined, cur = "SAR") => fmtMoney(v, cur, i.locale);
  const duration = (from: Date | string, to: Date | string | null = null) => {
    const ms = (to ? new Date(to) : new Date()).getTime() - new Date(from).getTime();
    const h = ms / 3_600_000;
    if (h < 1) return i.locale === "ar" ? `${Math.max(1, Math.round(h * 60))} دقيقة` : `${Math.max(1, Math.round(h * 60))} min`;
    if (h < 48) return i.locale === "ar" ? `${Math.round(h)} ساعة` : `${Math.round(h)} h`;
    return i.locale === "ar" ? `${(h / 24).toFixed(1)} يوم` : `${(h / 24).toFixed(1)} d`;
  };
  return { user, actor: user, ...i, flash, one, date, dateTime, money, duration, allow: (p: Permission) => can(user.role, p, user.deptCode) };
}
