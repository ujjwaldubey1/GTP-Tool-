import { resolveMx } from "node:dns/promises";
import { emailDomain, normalizeEmail } from "../domain/normalize";
import { isSharedInbox } from "./shared-inbox";

export const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "10minutemail.com",
  "trashmail.com",
  "sharklasers.com",
  "throwawaymail.com",
  "getnada.com",
  "maildrop.cc",
  "discard.email",
  "fakeinbox.com",
  "mailnesia.com",
  "moakt.com",
  "emailondeck.com",
]);

export type MxRecord = { exchange: string; priority: number };
export type DnsResolver = (domain: string) => Promise<MxRecord[]>;

export type PrefilterDecision = "PASS" | "FAIL_SYNTAX" | "FAIL_DISPOSABLE" | "FAIL_SHARED" | "FAIL_NO_MX" | "INCONCLUSIVE";

export type PrefilterResult = {
  decision: PrefilterDecision;
  status: "invalid" | null;
  drop: boolean;
  reason: string;
  email: string | null;
};

export const DNS_TIMEOUT_MS = 3000;

const TRANSIENT = new Set(["ETIMEOUT", "ESERVFAIL", "EAI_AGAIN", "ETIMEOUT"]);
const NO_MX = new Set(["ENOTFOUND", "ENODATA"]);

function fail(decision: Exclude<PrefilterDecision, "PASS" | "INCONCLUSIVE">, reason: string, email: string | null): PrefilterResult {
  return { decision, status: "invalid", drop: true, reason, email };
}

export async function liveDnsResolver(domain: string): Promise<MxRecord[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      resolveMx(domain),
      new Promise<MxRecord[]>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("DNS lookup timed out"), { code: "ETIMEOUT" })), DNS_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function defaultDnsResolver(): DnsResolver {
  if (process.env.VITEST) {
    return async () => [{ exchange: "mx.vitest.invalid", priority: 10 }];
  }
  return liveDnsResolver;
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/timed out/i.test(message)) return "ETIMEOUT";
  return "";
}

export async function preVerifyEmail(
  email: string,
  options: { dnsResolver?: DnsResolver; skipMx?: boolean } = {},
): Promise<PrefilterResult> {
  const normalized = normalizeEmail(email);
  if (!normalized) return fail("FAIL_SYNTAX", "email syntax is invalid", null);

  const domain = emailDomain(normalized);
  if (DISPOSABLE_DOMAINS.has(domain)) return fail("FAIL_DISPOSABLE", `disposable domain ${domain}`, normalized);
  if (isSharedInbox(normalized)) return fail("FAIL_SHARED", `shared inbox ${normalized}`, normalized);

  if (options.skipMx) return { decision: "PASS", status: null, drop: false, reason: "mx skipped", email: normalized };

  const resolver = options.dnsResolver ?? defaultDnsResolver();
  try {
    const records = await resolver(domain);
    if (records.length >= 1) return { decision: "PASS", status: null, drop: false, reason: "mx found", email: normalized };
    return fail("FAIL_NO_MX", `no MX records for ${domain}`, normalized);
  } catch (error) {
    const code = errorCode(error);
    if (NO_MX.has(code)) return fail("FAIL_NO_MX", `no MX records for ${domain}`, normalized);
    if (TRANSIENT.has(code) || !code) {
      return { decision: "INCONCLUSIVE", status: null, drop: false, reason: "prefilter_dns_timeout", email: normalized };
    }
    return { decision: "INCONCLUSIVE", status: null, drop: false, reason: "prefilter_dns_timeout", email: normalized };
  }
}
