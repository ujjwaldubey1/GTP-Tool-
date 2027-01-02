import { NextResponse, type NextRequest } from "next/server";
import { isAuthEnabled, isPublicPath } from "./lib/auth/config";
import { decodeSessionCookie, SESSION_COOKIE } from "./lib/auth/cookie";

export function proxy(request: NextRequest) {
  if (!isAuthEnabled()) return NextResponse.next();
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  const token = decodeSessionCookie(request.cookies.get(SESSION_COOKIE)?.value);
  if (token) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
