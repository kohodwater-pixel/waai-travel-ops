import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { AppError, ensure, type Actor } from "./context";

export const INTEGRATIONS = {
  EMAIL_SMTP: { fields: ["host", "port", "secure", "user", "password", "fromName", "fromEmail"], secret: ["password"] },
  WHATSAPP: { fields: ["phoneNumberId", "accessToken", "apiVersion"], secret: ["accessToken"] },
  BOOKING_SYSTEM: { fields: ["provider", "baseUrl", "apiKey", "agencyId"], secret: ["apiKey"] },
} as const;
export type IntegrationKey = keyof typeof INTEGRATIONS;

export async function getIntegration(key: IntegrationKey) {
  return db.query.integrationSettings.findFirst({ where: eq(schema.integrationSettings.key, key) });
}

/** Returns settings with secrets masked — for the UI. */
export async function listIntegrations(actor: Actor) {
  ensure(actor, "settings:manage");
  const rows = await db.select().from(schema.integrationSettings);
  return (Object.keys(INTEGRATIONS) as IntegrationKey[]).map((key) => {
    const r = rows.find((x) => x.key === key);
    const cfg: Record<string, string> = { ...(r?.config ?? {}) };
    for (const s of INTEGRATIONS[key].secret) if (cfg[s]) cfg[s] = "••••••••";
    return { key, enabled: r?.enabled ?? false, config: cfg, lastTestAt: r?.lastTestAt ?? null, lastTestOk: r?.lastTestOk ?? null, lastTestMessage: r?.lastTestMessage ?? null };
  });
}

export async function saveIntegration(actor: Actor, key: IntegrationKey, enabled: boolean, config: Record<string, string>) {
  ensure(actor, "settings:manage");
  const existing = await getIntegration(key);
  const merged: Record<string, string> = { ...(existing?.config ?? {}) };
  for (const f of INTEGRATIONS[key].fields) {
    const v = config[f];
    if (v === undefined) continue;
    if ((INTEGRATIONS[key].secret as readonly string[]).includes(f) && (v === "" || v === "••••••••")) continue; // keep old secret
    merged[f] = v.trim();
  }
  await db.insert(schema.integrationSettings).values({ key, enabled, config: merged, updatedById: actor.id })
    .onConflictDoUpdate({ target: schema.integrationSettings.key, set: { enabled, config: merged, updatedById: actor.id, updatedAt: new Date() } });
  await audit({ userId: actor.id, action: "UPDATE", entityType: "integration", summary: `${key} enabled=${enabled}` });
}

async function recordTest(key: IntegrationKey, ok: boolean, message: string) {
  await db.update(schema.integrationSettings).set({ lastTestAt: new Date(), lastTestOk: ok, lastTestMessage: message.slice(0, 500) })
    .where(eq(schema.integrationSettings.key, key));
}

function smtpTransport(cfg: Record<string, string>) {
  if (!cfg.host || !cfg.port || !cfg.fromEmail) throw new AppError("EMAIL_NOT_CONFIGURED");
  return nodemailer.createTransport({
    host: cfg.host, port: Number(cfg.port), secure: cfg.secure === "true",
    auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
    connectionTimeout: 10_000,
  });
}

/** Real connectivity test — the integration is shown as working only after this succeeds. */
export async function testIntegration(actor: Actor, key: IntegrationKey) {
  ensure(actor, "settings:manage");
  const s = await getIntegration(key);
  if (!s) throw new AppError("NOT_CONFIGURED");
  try {
    if (key === "EMAIL_SMTP") {
      await smtpTransport(s.config).verify();
    } else if (key === "WHATSAPP") {
      const v = s.config.apiVersion || "v21.0";
      const res = await fetch(`https://graph.facebook.com/${v}/${s.config.phoneNumberId}?fields=display_phone_number`, {
        headers: { Authorization: `Bearer ${s.config.accessToken}` }, signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    } else {
      if (!s.config.baseUrl) throw new Error("baseUrl missing");
      const res = await fetch(s.config.baseUrl, { headers: s.config.apiKey ? { Authorization: `Bearer ${s.config.apiKey}` } : {}, signal: AbortSignal.timeout(10_000) });
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
    }
    await recordTest(key, true, "OK");
    await audit({ userId: actor.id, action: "TEST_OK", entityType: "integration", summary: key });
    return { ok: true, message: "OK" };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await recordTest(key, false, message);
    await audit({ userId: actor.id, action: "TEST_FAILED", entityType: "integration", summary: `${key}: ${message}` });
    return { ok: false, message };
  }
}

export async function sendEmail(msg: { to: string; subject: string; text: string; attachments?: { filename: string; content: Buffer; contentType?: string }[] }) {
  const s = await getIntegration("EMAIL_SMTP");
  if (!s?.enabled) throw new AppError("EMAIL_NOT_ENABLED");
  if (!s.lastTestOk) throw new AppError("EMAIL_NOT_TESTED");
  const t = smtpTransport(s.config);
  await t.sendMail({
    from: s.config.fromName ? `"${s.config.fromName}" <${s.config.fromEmail}>` : s.config.fromEmail,
    to: msg.to, subject: msg.subject, text: msg.text, attachments: msg.attachments,
  });
}

export async function sendWhatsApp(msg: { to: string; text: string }) {
  const s = await getIntegration("WHATSAPP");
  if (!s?.enabled) throw new AppError("WHATSAPP_NOT_ENABLED");
  if (!s.lastTestOk) throw new AppError("WHATSAPP_NOT_TESTED");
  const v = s.config.apiVersion || "v21.0";
  const res = await fetch(`https://graph.facebook.com/${v}/${s.config.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${s.config.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: msg.to.replace(/[^\d]/g, ""), type: "text", text: { body: msg.text } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`WhatsApp HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
