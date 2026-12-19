import "server-only";
import { cookies } from "next/headers";
import { makeT, type Locale } from "./i18n";
import { getSessionUser } from "./auth";

export async function getLocale(): Promise<Locale> {
  const c = (await cookies()).get("locale")?.value;
  if (c === "ar" || c === "en") return c;
  const u = await getSessionUser();
  return u?.locale ?? "ar";
}

export async function getI18n() {
  return makeT(await getLocale());
}
