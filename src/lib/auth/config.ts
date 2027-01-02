/** AUTH_ENABLED=false is the only way to keep local legacy tests and CLI unauthenticated. */
export function isAuthEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const flag = env.AUTH_ENABLED?.trim().toLowerCase();
  if (flag === "false" || flag === "0") return false;
  if (flag === "true" || flag === "1") return true;
  return env.NODE_ENV === "production";
}

export function isPublicPath(pathname: string): boolean {
  if (pathname === "/login" || pathname === "/signup" || pathname === "/inbound") return true;
  if (pathname.startsWith("/api/auth/login") || pathname.startsWith("/api/auth/signup") || pathname.startsWith("/api/auth/logout")) return true;
  if (pathname === "/api/inbound" || pathname === "/api/health") return true;
  if (pathname.startsWith("/api/webhooks/")) return true;
  if (pathname.startsWith("/api/cron/")) return true;
  if (pathname.startsWith("/_next/") || pathname === "/favicon.ico") return true;
  return false;
}
