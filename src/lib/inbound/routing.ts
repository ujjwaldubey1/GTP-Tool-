import type { Brain } from "../brain/loader";
import type { Account, Signal } from "../db";
import { isNamedApprover } from "../db/outbound";
import { INBOUND_LIMITS } from "../domain/constants";
import { domainAndParents, normalizeDomain, normalizeUrl } from "../domain/normalize";
import { findSegment } from "../drafting/brief";
import { findDisqualifiers } from "../qualification/engine";
import type { InboundConfig, InboundOwners, RoutingContext, RoutingDecision } from "./types";

type Env = Record<string, string | undefined>;

export const PERSONAL_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "aol.com",
] as const;

export const DEFAULT_OWNERS: InboundOwners = { default: "Ujjwal Dubey", security: "Sanil Almeida", fallback: "Ujjwal Dubey" };

/** Maps gtm-brain/icp.md segment ids onto routing buckets. */
const WEB3_SEGMENTS = ["web3_contracts", "web3_smart_contracts", "pre_launch"];
const SECURITY_SEGMENTS = ["fintech_saas", "enterprise_security"];
const SECURITY_SIGNALS = /\b(fintech|saas|payments?|banking|pen ?test(ing)?|penetration test(ing)?|post[- ]quantum|pqc)\b/i;

export function isPersonalEmailDomain(domain: string): boolean {
  const key = normalizeDomain(domain);
  return key !== null && domainAndParents(key).some((d) => (PERSONAL_EMAIL_DOMAINS as readonly string[]).includes(d));
}

function owner(value: string | undefined, fallback: string): string {
  const name = value?.replace(/\s+/g, " ").trim();
  return isNamedApprover(name) ? name : fallback;
}

function intIn(value: string | undefined, fallback: number, max: number): number {
  const n = Number(value?.trim() || NaN);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

export function loadInboundConfig(env: Env = process.env): InboundConfig {
  const cal = normalizeUrl(env.CAL_COM_URL);
  return {
    owners: {
      default: owner(env.INBOUND_DEFAULT_OWNER, DEFAULT_OWNERS.default),
      security: owner(env.INBOUND_SECURITY_OWNER, DEFAULT_OWNERS.security),
      fallback: owner(env.INBOUND_FALLBACK_OWNER, DEFAULT_OWNERS.fallback),
    },
    timeoutMs: intIn(env.INBOUND_ENRICH_TIMEOUT_MS, INBOUND_LIMITS.defaultTimeoutMs, INBOUND_LIMITS.maxTimeoutMs),
    lookupsPerDay: intIn(env.MAX_INBOUND_LOOKUPS_PER_DAY, INBOUND_LIMITS.defaultLookupsPerDay, INBOUND_LIMITS.maxLookupsPerDay),
    calComUrl: cal?.startsWith("https://") ? cal : null,
  };
}

export function fallbackDecision(reason: string, owners: InboundOwners = DEFAULT_OWNERS): RoutingDecision {
  return { route: "fallback_human", owner: owners.fallback, fallbackReason: reason.slice(0, 500), segmentId: null, segmentLabel: null, offer: null };
}

export function routeInboundLead(context: RoutingContext, brain: Brain | null): RoutingDecision {
  const owners = context.owners ?? DEFAULT_OWNERS;
  const fallback = (reason: string) => fallbackDecision(reason, owners);

  if (context.suppressionReason) return fallback(`suppressed, manual review required: ${context.suppressionReason}`);
  if (isPersonalEmailDomain(context.domain) || context.enrichmentStatus === "skipped_personal_email") {
    return fallback(`personal email domain ${context.domain}`);
  }
  if (context.enrichmentStatus === "timeout") return fallback(`enrichment timed out: ${context.failureReason ?? "no response"}`);
  if (context.enrichmentStatus === "failed") return fallback(`enrichment failed: ${context.failureReason ?? "unknown error"}`);
  const e = context.enrichment;
  if (!e) return fallback(`enrichment returned no company: ${context.failureReason ?? "empty result"}`);
  if (!brain) return fallback("gtm-brain could not be loaded");

  const account = { name: e.companyName, domain: e.domain, segment: e.segment, icpFitReasoning: e.fitSummary } as Account;
  const signals = e.signal ? [{ description: e.signal.description } as Signal] : [];
  const disqualified = findDisqualifiers(account, signals, brain.icp);
  if (disqualified.length) return fallback(`ICP review required: ${disqualified[0]}`);

  const segment = findSegment({ segment: e.segment }, brain) ?? brain.icp.segments.find((s) => s.id === e.segment);
  const base = { fallbackReason: null, segmentId: segment?.id ?? null, segmentLabel: segment?.label ?? null };
  const segmentId = segment?.id ?? e.segment ?? "";

  if (WEB3_SEGMENTS.includes(segmentId)) {
    return { ...base, route: "web3_audit_priority", owner: owners.default, offer: "Web5 Audit" };
  }
  const evidence = [e.segment ?? "", e.fitSummary ?? "", e.signal?.description ?? ""].join(" ");
  if (SECURITY_SEGMENTS.includes(segmentId) || (!segment && SECURITY_SIGNALS.test(evidence))) {
    return { ...base, route: "security_review", owner: owners.security, offer: "penetration testing and secure code review" };
  }
  if ((e.fitScore ?? 0) >= INBOUND_LIMITS.highFitScore) {
    return { ...base, route: "web3_audit_priority", owner: owners.default, offer: "secure code review" };
  }
  return { ...base, route: "general_inbound", owner: owners.default, offer: segment ? "secure code review" : null };
}
