import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { PRODUCTION_LIMITS } from "../domain/constants";

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

function hmac(secret: string, payload: string): Buffer {
  return createHmac("sha256", secret).update(payload, "utf8").digest();
}

function matches(expected: Buffer, candidate: string): boolean {
  const hex = candidate.trim().replace(/^sha256=/i, "");
  return HEX_SHA256.test(hex) && timingSafeEqual(expected, Buffer.from(hex, "hex"));
}

/**
 * Accepts Exa's `t=<unix>,v1=<hex>` form over `<t>.<body>`, or a plain
 * `<hex>` / `sha256=<hex>` HMAC of the body.
 */
export function verifyExaSignature(rawBody: string, header: string | null | undefined, secret: string | null | undefined, now = new Date()): boolean {
  const key = secret?.trim();
  const value = header?.trim();
  if (!key || !value || value.length > 1024) return false;

  if (!/(^|,)\s*t=/.test(value)) return matches(hmac(key, rawBody), value);

  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of value.split(",")) {
    const cut = part.indexOf("=");
    if (cut < 0) continue;
    const name = part.slice(0, cut).trim();
    const content = part.slice(cut + 1).trim();
    if (name === "t" && timestamp === null) timestamp = content;
    else if (name === "v1") signatures.push(content);
  }
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || signatures.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > PRODUCTION_LIMITS.signatureToleranceSeconds) return false;
  const expected = hmac(key, `${timestamp}.${rawBody}`);
  return signatures.map((s) => matches(expected, s)).some(Boolean);
}

export function signExaPayload(rawBody: string, secret: string, now = new Date()): string {
  const t = Math.floor(now.getTime() / 1000);
  return `t=${t},v1=${hmac(secret.trim(), `${t}.${rawBody}`).toString("hex")}`;
}

/** Hashing first gives equal-length buffers, so the comparison leaks no length. */
export function verifyCronSecret(authHeader: string | null | undefined, secret: string | null | undefined): boolean {
  const expected = secret?.trim();
  const token = /^Bearer\s+(\S+)$/i.exec(authHeader?.trim() ?? "")?.[1];
  if (!expected || !token) return false;
  const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
  return timingSafeEqual(digest(token), digest(expected));
}
