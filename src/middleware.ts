import { NextResponse, type NextRequest } from "next/server";

/** Cheap gate: anything except login, portal, public APIs and assets needs a session cookie. Real verification happens server-side. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const open = pathname.startsWith("/login") || pathname.startsWith("/portal") || pathname.startsWith("/api/portal") || pathname.startsWith("/api/cron") || pathname.startsWith("/api/health");
  if (open || req.cookies.get("waai_session")) {
    const res = NextResponse.next();
    res.headers.set("X-Frame-Options", "DENY");
    res.headers.set("Referrer-Policy", "same-origin");
    res.headers.set("X-Content-Type-Options", "nosniff");
    return res;
  }
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
