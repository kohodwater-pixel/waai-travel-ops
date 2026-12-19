import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, ForbiddenError, type Permission, type Role } from "./rbac";

const COOKIE = "waai_session";
const MAX_AGE = 60 * 60 * 12; // 12h

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (32+ chars)");
  return new TextEncoder().encode(s);
}

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  departmentId: string | null;
  deptCode: string | null;
  locale: "ar" | "en";
};

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 10);
}

export async function verifyCredentials(email: string, password: string) {
  const user = await db.query.users.findFirst({ where: eq(schema.users.email, email.trim().toLowerCase()) });
  if (!user || !user.active) return null;
  const ok = await bcrypt.compare(password, user.passwordHash);
  return ok ? user : null;
}

export async function createSession(userId: string) {
  const token = await new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  const c = await cookies();
  c.set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: MAX_AGE,
    secure: process.env.NODE_ENV === "production" && (process.env.APP_URL ?? "").startsWith("https"),
  });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub) return null;
    const u = await db.query.users.findFirst({ where: eq(schema.users.id, payload.sub), with: { department: true } });
    if (!u || !u.active) return null;
    return {
      id: u.id, name: u.name, email: u.email, role: u.role,
      departmentId: u.departmentId, deptCode: u.department?.code ?? null, locale: (u.locale === "en" ? "en" : "ar"),
    };
  } catch {
    return null;
  }
}

/** For pages: redirect to login when signed out, to /forbidden when not permitted. */
export async function requireUser(perm?: Permission): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  if (perm && !can(u.role, perm, u.deptCode)) redirect("/forbidden");
  return u;
}

/** For server actions: throws instead of redirecting. */
export async function assertUser(perm?: Permission): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) throw new Error("UNAUTHENTICATED");
  if (perm && !can(u.role, perm, u.deptCode)) throw new ForbiddenError(perm);
  return u;
}

export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null;
}
