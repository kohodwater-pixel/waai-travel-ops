import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { runAlerts } from "@/server/alerts";

export const dynamic = "force-dynamic";

/** Called by a scheduler: GET /api/cron/alerts?key=CRON_SECRET (or header x-cron-key). */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const url = new URL(req.url);
  const key = req.headers.get("x-cron-key") ?? url.searchParams.get("key") ?? "";
  const ok = secret.length >= 8 && key.length === secret.length && timingSafeEqual(Buffer.from(key), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const created = await runAlerts();
  return NextResponse.json({ ok: true, created, at: new Date().toISOString() });
}
