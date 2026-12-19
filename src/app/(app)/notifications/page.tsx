import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { ActionForm, Badge, Card, Empty, Flash, PageHeader, toneFor } from "@/components/ui";
import { readNotificationsAction, runAlertsAction } from "@/app/actions";

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx(undefined, await searchParams);
  const { t, user, dateTime, allow } = c;
  const rows = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id)).orderBy(desc(schema.notifications.createdAt)).limit(200);
  return (
    <>
      <PageHeader title={t("notifications")} actions={<>
        {allow("management:view") && <ActionForm action={runAlertsAction} label={c.locale === "ar" ? "فحص التنبيهات الآن" : "Check alerts now"} variant="secondary" />}
        <ActionForm action={readNotificationsAction} label={t("markAllRead")} variant="secondary" />
      </>} />
      <Flash {...c.flash} />
      <Card pad={false}>
        {rows.length === 0 ? <div className="p-5"><Empty>{t("empty")}</Empty></div> : (
          <ul className="divide-y divide-ink-100">
            {rows.map((n) => (
              <li key={n.id} className={`flex flex-wrap items-center gap-3 px-5 py-3 ${n.readAt ? "" : "bg-sand-50"}`}>
                <Badge tone={toneFor(n.severity)}>{n.severity}</Badge>
                <div className="min-w-0 flex-1">
                  <div className={`text-sm ${n.readAt ? "text-ink-600" : "font-medium"}`}>{n.title}</div>
                  {n.body && <div className="truncate text-xs text-ink-500">{n.body}</div>}
                  <div className="text-xs text-ink-400">{dateTime(n.createdAt)}</div>
                </div>
                <ActionForm action={readNotificationsAction} hidden={{ id: n.id, link: n.link ?? "" }} label={t("open")} variant="ghost" size="sm" />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
