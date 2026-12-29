import { LIMITS } from "./constants";

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const SECRET_PARAM =
  /(pass(word|wd)|secret|token|api[-_]?key|apikey|^auth$|authorization|signature|credential|session|access[-_]?key)/i;

function isValidHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((label) => LABEL.test(label))) return false;
  return TLD.test(labels[labels.length - 1]);
}

/** Turn a messy website value into the account key, or null if it is not a domain. */
export function normalizeDomain(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw || raw.length > LIMITS.urlMax || /\s/.test(raw) || raw.includes("\\")) return null;

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw);
  if (scheme && !["http", "https"].includes(scheme[1].toLowerCase())) return null;
  if (!scheme && raw.startsWith("/")) return null;

  const candidate = scheme ? raw : `https://${raw}`;
  const authority = candidate.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/, 1)[0];
  if (!authority || authority.includes("@") || authority.includes(":") || authority.includes("%")) {
    return null;
  }

  let host: string;
  try {
    host = new URL(candidate).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("www.")) host = host.slice(4);
  if (host.startsWith("www.")) return null;
  return isValidHostname(host) ? host : null;
}

/** The domain itself and each parent domain, used to match suppression entries. */
export function domainAndParents(domain: string): string[] {
  const labels = domain.split(".");
  const result: string[] = [];
  for (let i = 0; i < labels.length - 1; i++) result.push(labels.slice(i).join("."));
  return result;
}

export function normalizeEmail(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim().toLowerCase();
  if (!raw || raw.length > 254 || /\s/.test(raw)) return null;
  const parts = raw.split("@");
  if (parts.length !== 2) return null;
  const [local, host] = parts;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(local)) return null;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  if (!/^[a-z0-9.-]+$/.test(host) || !isValidHostname(host)) return null;
  return `${local}@${host}`;
}

export function emailDomain(email: string): string {
  return email.slice(email.indexOf("@") + 1);
}

/** Canonical http(s) URL used for evidence links and dedupe keys. */
export function normalizeUrl(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw || raw.length > LIMITS.urlMax || /\s/.test(raw) || raw.includes("\\")) return null;
  if (!/^https?:\/\/[^/]/i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.replace(/\.$/, "");
  if (!isValidHostname(host)) return null;
  for (const key of url.searchParams.keys()) {
    if (SECRET_PARAM.test(key)) return null;
  }
  url.hostname = host;
  url.hash = "";
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
  return `${url.protocol}//${url.host}${path}${url.search}`;
}

/** Profile links identify a person, so scheme, www and tracking params are ignored. */
export function normalizeProfileUrl(input: string | null | undefined): string | null {
  const normalized = normalizeUrl(input);
  if (!normalized) return null;
  const url = new URL(normalized);
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname === "/" ? "" : url.pathname;
  return `https://${host}${path}`;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function isCalendarDate(y: number, m: number, d: number): boolean {
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Accepts YYYY-MM-DD or an ISO timestamp with a zone. Returns a UTC YYYY-MM-DD. */
export function normalizeDate(input: string | null | undefined, now: Date = new Date()): string | null {
  const raw = (input ?? "").trim();
  let result: string;
  const dateOnly = DATE_ONLY.exec(raw);
  if (dateOnly) {
    if (!isCalendarDate(+dateOnly[1], +dateOnly[2], +dateOnly[3])) return null;
    result = raw;
  } else {
    const ts = normalizeTimestamp(raw);
    if (!ts) return null;
    result = ts.slice(0, 10);
  }
  // One day of slack covers operators whose local date is ahead of UTC.
  const latest = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
  return result > latest ? null : result;
}

export function normalizeTimestamp(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  const m = DATE_TIME.exec(raw);
  if (!m) return null;
  if (!isCalendarDate(+m[1], +m[2], +m[3])) return null;
  if (+m[4] > 23 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59)) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function nowUtc(): string {
  return new Date().toISOString();
}

export function normalizeNameKey(name: string): string {
  return name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalizeSignalType(input: string): string {
  return input.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** Remove secret-looking values before anything reaches the event log. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (typeof value === "string") {
    return value
      .replace(/(\/\/)[^/\s@]+@/g, "$1[redacted]@")
      .replace(/([?&;]|^|\s)([a-z0-9_-]*(?:pass(?:word)?|secret|token|api[-_]?key|apikey|authorization|signature|credential|session|access[-_]?key)[a-z0-9_-]*)=([^&\s]*)/gi, "$1$2=[redacted]")
      .replace(/\b(bearer)\s+[a-z0-9._~+/-]+=*/gi, "$1 [redacted]")
      .slice(0, 500);
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_PARAM.test(k) ? "[redacted]" : redact(v, depth + 1)]),
    );
  }
  return value;
}
