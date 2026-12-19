import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n-server";
import { can, type Permission } from "@/lib/rbac";
import { Sidebar, Icon, type NavGroup } from "@/components/nav";
import { logoutAction, setLocaleAction } from "@/app/actions";
import { listDepartments } from "@/server/admin";
import { unreadCount } from "@/server/notify";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const { t, e, locale } = await getI18n();
  const allow = (p: Permission) => can(user.role, p, user.deptCode);
  const [unread, depts, appr] = await Promise.all([
    unreadCount(user.id),
    listDepartments(),
    db.execute<{ n: number }>(sql`select count(*)::int n from approvals where status = 'PENDING'`),
  ]);
  const approvalsBadge = allow("quotes:approve") || allow("invoices:approve") || allow("messages:approve") ? Number(appr.rows[0]?.n ?? 0) : 0;

  const groups: NavGroup[] = [
    { items: [
      { href: "/", label: t("dashboard"), icon: "home" },
      { href: "/notifications", label: t("notifications"), icon: "bell", badge: unread },
      ...(approvalsBadge || allow("quotes:approve") ? [{ href: "/approvals", label: t("approvals"), icon: "check", badge: approvalsBadge }] : []),
      { href: "/tasks", label: t("tasks"), icon: "list" },
      { href: "/calendar", label: t("calendar"), icon: "cal" },
    ] },
    { label: "CRM", items: [
      ...(allow("customers:read") ? [{ href: "/customers", label: t("customers"), icon: "users" }] : []),
      ...(allow("requests:read") ? [{ href: "/requests", label: t("requests"), icon: "inbox" }] : []),
      ...(allow("quotes:read") ? [{ href: "/quotes", label: t("quotes"), icon: "doc" }] : []),
      ...(allow("bookings:read") ? [{ href: "/bookings", label: t("bookings"), icon: "plane" }] : []),
      ...(allow("messages:write") ? [{ href: "/messages", label: t("messages"), icon: "send" }] : []),
    ] },
    { label: t("departments"), items: depts.map((d) => ({ href: `/departments/${d.code.toLowerCase()}`, label: locale === "ar" ? d.nameAr : d.nameEn, icon: ({ SALES: "chart", OPERATIONS: "plane", CUSTOMER_SERVICE: "chat", FINANCE: "money", PROCUREMENT: "box", MARKETING: "mega", MANAGEMENT: "layers" } as Record<string, string>)[d.code] })) },
    { label: t("workspaces"), items: [
      ...(allow("finance:read") ? [{ href: "/finance", label: t("finance"), icon: "money" }] : []),
      ...(allow("procurement:read") ? [{ href: "/procurement", label: t("procurement"), icon: "box" }] : []),
      ...(allow("service:read") ? [{ href: "/service", label: t("service"), icon: "chat" }] : []),
      ...(allow("marketing:read") ? [{ href: "/marketing", label: t("marketing"), icon: "mega" }] : []),
      ...(allow("reports:view") ? [{ href: "/reports", label: t("reports"), icon: "chart" }] : []),
    ] },
    { label: t("adminGroup"), items: [
      ...(allow("users:manage") ? [{ href: "/admin/users", label: t("users"), icon: "users" }] : []),
      ...(allow("settings:manage") ? [{ href: "/admin/settings", label: t("settings"), icon: "gear" }] : []),
      ...(user.role === "SUPER_ADMIN" ? [{ href: "/admin/import", label: locale === "ar" ? "استيراد رحلة" : "Import trip", icon: "inbox" }] : []),
      ...(allow("audit:read") ? [{ href: "/admin/audit", label: t("audit"), icon: "shield" }] : []),
    ] },
  ].filter((g) => g.items.length);

  const brand = (
    <Link href="/" className="block">
      <div className="text-lg font-bold tracking-tight text-white">Waai <span className="text-brand-500">Travel</span></div>
      <div className="text-xs text-ink-400">{t("appTagline")}</div>
    </Link>
  );

  return (
    <div className="min-h-screen">
      <Sidebar groups={groups} brand={brand} />
      <div className="lg:ps-64 print:ps-0">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-end gap-2 border-b border-ink-100 bg-white/85 px-4 backdrop-blur lg:px-8">
          <form action="/customers" className="me-auto hidden max-w-sm flex-1 sm:block ps-12 lg:ps-0">
            <input name="q" placeholder={`${t("search")}: ${t("customers")}، ${t("phone")}، ${t("passport")}…`}
              className="w-full rounded-xl border border-ink-100 bg-ink-50 px-3 py-1.5 text-sm outline-none focus:border-ink-300" />
          </form>
          <Link href="/notifications" className="relative rounded-xl p-2 text-ink-600 hover:bg-ink-100" aria-label={t("notifications")}>
            <Icon name="bell" />
            {unread > 0 && <span className="absolute -top-0.5 end-0 rounded-full bg-brand-500 px-1 text-[10px] font-semibold text-white num">{unread}</span>}
          </Link>
          <form action={setLocaleAction}>
            <input type="hidden" name="locale" value={locale === "ar" ? "en" : "ar"} />
            <button className="rounded-xl px-2.5 py-1.5 text-sm text-ink-600 hover:bg-ink-100">{locale === "ar" ? "EN" : "ع"}</button>
          </form>
          <div className="hidden text-end sm:block">
            <div className="text-sm font-medium leading-tight text-ink-800">{user.name}</div>
            <div className="text-[11px] text-ink-500">{e("role", user.role)}</div>
          </div>
          <form action={logoutAction}>
            <button className="rounded-xl px-2.5 py-1.5 text-sm text-ink-600 hover:bg-ink-100">{t("logout")}</button>
          </form>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
