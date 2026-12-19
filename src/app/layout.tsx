import type { Metadata, Viewport } from "next";
import "./globals.css";
import { getLocale } from "@/lib/i18n-server";

export const metadata: Metadata = {
  title: { default: "Waai Travel", template: "%s · Waai Travel" },
  description: "Waai Travel operations platform",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#161a24", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
