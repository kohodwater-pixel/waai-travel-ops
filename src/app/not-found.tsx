import Link from "next/link";
import { getI18n } from "@/lib/i18n-server";
export default async function NotFound() {
  const { t } = await getI18n();
  return <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center"><div className="text-5xl num">404</div><p className="text-lg">{t("notFound")}</p><Link href="/" className="text-sky-700 hover:underline">{t("dashboard")}</Link></div>;
}
