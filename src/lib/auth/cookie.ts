import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "gtm_session";
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function sessionSecret(env: Record<string, string | undefined> = process.env): string {
  return env.SESSION_SECRET?.trim() || env.APP_ENCRYPTION_KEY?.trim() || "gtm-dev-session-secret";
}

function sign(token: string, env?: Record<string, string | undefined>): string {
  return createHmac("sha256", sessionSecret(env)).update(token, "utf8").digest("hex");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function encodeSessionCookie(token: string, env?: Record<string, string | undefined>): string {
  return `${token}.${sign(token, env)}`;
}

export function decodeSessionCookie(value: string | null | undefined, env?: Record<string, string | undefined>): string | null {
  const raw = value?.trim() ?? "";
  const cut = raw.lastIndexOf(".");
  if (cut < 1) return null;
  const token = raw.slice(0, cut);
  const mac = raw.slice(cut + 1);
  if (!/^[0-9a-f]{64}$/i.test(token) || !/^[0-9a-f]{64}$/i.test(mac)) return null;
  const expected = Buffer.from(sign(token, env), "hex");
  const actual = Buffer.from(mac, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  return token;
}

export function sessionCookieOptions(env: Record<string, string | undefined> = process.env) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: env.NODE_ENV === "production",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}
