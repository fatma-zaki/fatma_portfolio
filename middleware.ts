import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, adminEnabled, authRequired, verifySession } from "@/lib/admin/auth";

/** Guards the /admin dashboard and its API. Everything else on the site is untouched. */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!adminEnabled()) return new NextResponse(null, { status: 404 });
  if (pathname === "/admin/login" || pathname === "/api/admin/login") return NextResponse.next();
  if (!authRequired()) return NextResponse.next();
  if (await verifySession(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Signed out — please log in again" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/admin/login", request.url));
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*"],
};
