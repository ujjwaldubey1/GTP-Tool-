import { syncSuppressionFromBrain } from "../brain/loader";
import type { Account, Context, EnrichmentAttempt, Person, Repository, Run, Signal } from "../db";
import { getContactability, type ContactabilityResult } from "../domain/contactability";
import type { AttemptStatus, EnrichmentStage } from "../domain/constants";
import { emailDomain, normalizeEmail, normalizeNameKey, normalizeProfileUrl, normalizeTimestamp, normalizeUrl, nowUtc } from "../domain/normalize";
import {
  ProviderError,
  type EnrichmentCaps,
  type EnrichmentProviders,
  type VerificationVerdict,
} from "../providers/enrichment-types";
import { guardedFindEmail, guardedFindPeople, guardedVerifyEmail } from "./guarded";
import type { DnsResolver } from "./prefilter";
import { isSharedInbox, SHARED_INBOXES } from "./shared-inbox";
import { checkWorkspacePlanQuota } from "../billing/plans";
import { getActiveWorkspaceId } from "../workspace/context";

export { getContactability, isSharedInbox, SHARED_INBOXES };

const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "icloud.com", "proton.me", "protonmail.com", "aol.com"]);

export function isQualifiedForEnrichment(account: Account, signals: Signal[], minSignalScore: number): { ok: boolean; reason: string } {
  if (account.status === "held" || account.status === "disqualified") return { ok: false, reason: `account is ${account.status}` };
  if (account.qualificationStatus === "shortlisted") return { ok: true, reason: `shortlisted with score ${account.qualificationScore}` };
  if (account.qualificationStatus) return { ok: false, reason: `qualification status is ${account.qualificationStatus}` };
  if (account.status === "qualified") return { ok: true, reason: "account marked qualified" };
  const best = Math.max(-1, ...signals.map((s) => s.totalScore ?? -1));
  return best >= minSignalScore
    ? { ok: true, reason: `top signal score ${best}` }
    : { ok: false, reason: `no signal scored at least ${minSignalScore}` };
}

export type EnrichmentBudget = { limit: number; used: number };

export type EnrichOptions = {
  repo: Repository;
  providers: EnrichmentProviders;
  caps: EnrichmentCaps;
  actor: string;
  /** Operator explicitly selected this single account, bypassing the qualification threshold. */
  operatorSelected?: boolean;
  /** Reason for enriching a disqualified or held account. Logged. Never overrides suppression. */
  operatorOverride?: string;
  brainDir?: string;
  /** Share a run and budget across several accounts. */
  runId?: number;
  budget?: EnrichmentBudget;
  forceRefresh?: boolean;
  now?: Date;
  dnsResolver?: DnsResolver;
};

export type PersonEnrichment = {
  person: Person;
  contactability: ContactabilityResult;
  trail: EnrichmentAttempt[];
  outcome: "enriched" | "miss" | "skipped" | "suppressed" | "error" | "cap_reached";
};

export type EnrichmentReport = {
  status: "ok" | "suppressed" | "rejected" | "failed";
  reason: string;
  runId: number | null;
  run: Run | null;
  dryRun: boolean;
  discovery: EnrichmentAttempt | null;
  people: PersonEnrichment[];
  rejectedPeople: { name: string; reason: string }[];
  enrichmentsUsed: number;
  enrichmentLimit: number;
};

function scrub<T>(value: T, secrets: string[]): T {
  const active = secrets.filter((s) => s.length >= 4);
  if (value === undefined || value === null || active.length === 0) return value;
  let text = JSON.stringify(value);
  for (const secret of active) {
    text = text.split(secret).join("[redacted]").split(encodeURIComponent(secret)).join("[redacted]");
  }
  return JSON.parse(text) as T;
}

function errorInfo(error: unknown): { message: string; raw: unknown } {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return {
    message: typeof status === "number" ? `HTTP ${status}: ${message}` : message,
    raw: error instanceof ProviderError && error.raw ? error.raw : { error: message },
  };
}

const VERDICTS: VerificationVerdict[] = ["valid", "catch_all", "invalid", "unknown"];

export async function enrichAccountContacts(accountId: number, options: EnrichOptions): Promise<EnrichmentReport> {
  const { repo, providers, caps, actor } = options;
  const budget = options.budget ?? { limit: caps.maxEnrichmentsPerRun, used: 0 };
  const base = { dryRun: providers.dryRun, discovery: null, people: [], rejectedPeople: [], enrichmentLimit: budget.limit };
  const stop = (status: EnrichmentReport["status"], reason: string): EnrichmentReport => ({
    ...base, status, reason, runId: options.runId ?? null, run: null, enrichmentsUsed: budget.used,
  });

  const account = repo.getAccount(accountId);
  if (!account) {
    repo.recordRejection("account", "enrichment.run", "account not found", { actor, runId: options.runId });
    return stop("rejected", "account not found");
  }
  const preCtx: Context = { actor, runId: options.runId ?? null };
  try {
    syncSuppressionFromBrain({ repo, actor, runId: preCtx.runId, dir: options.brainDir });
  } catch {
    return stop("failed", "could not sync gtm-brain/suppression.md");
  }
  if (repo.isDomainSuppressed(account.domain) || account.qualificationStatus === "suppressed") {
    const reason = `${account.domain} is suppressed`;
    repo.recordDecision({ entityType: "account", entityId: account.id, action: "enrichment.run", outcome: "suppressed", reason, details: { domain: account.domain } }, preCtx);
    return stop("suppressed", reason);
  }
  const qualified = isQualifiedForEnrichment(account, repo.listSignals(account.id), caps.minSignalScore);
  const blockedStatus = account.status === "held" || account.status === "disqualified";
  const unqualified = account.qualificationStatus === "disqualified" || account.qualificationStatus === "hold";
  if (unqualified && !blockedStatus) {
    const override = options.operatorOverride?.trim();
    const details = { domain: account.domain, qualificationStatus: account.qualificationStatus, reasons: account.qualificationReasons ?? [] };
    if (!override) {
      repo.recordDecision({ entityType: "account", entityId: account.id, action: "enrichment_blocked_unqualified", outcome: "held", reason: qualified.reason, details }, preCtx);
      return stop("rejected", qualified.reason);
    }
    repo.recordDecision({ entityType: "account", entityId: account.id, action: "enrichment_override", outcome: "held", reason: `operator override: ${override}`.slice(0, 500), details }, preCtx);
  } else if (!qualified.ok && (!options.operatorSelected || blockedStatus)) {
    repo.recordRejection("account", "enrichment.run", qualified.reason, preCtx, { domain: account.domain });
    return stop("rejected", qualified.reason);
  }
  if (budget.used >= budget.limit) {
    const reason = `enrichment cap of ${budget.limit} reached`;
    repo.recordDecision({ entityType: "account", entityId: account.id, action: "cap_reached", outcome: "held", reason, details: { cap: "MAX_ENRICHMENTS_PER_RUN", limit: budget.limit, used: budget.used } }, preCtx);
    return stop("rejected", reason);
  }
  const planGate = checkWorkspacePlanQuota(getActiveWorkspaceId(), "enrichment", { repo, actor });
  if (!planGate.ok) return stop("rejected", planGate.reason);

  const ownsRun = options.runId === undefined;
  const runId = options.runId ?? repo.startRun("enrichment", { actor }, { target: account.domain, dryRun: providers.dryRun }).id;
  const ctx = { actor, runId };

  const attempt = (personId: number | null, stage: EnrichmentStage, providerName: string, status: AttemptStatus, summary: string, raw?: unknown, verdict?: VerificationVerdict) =>
    repo.recordAttempt(
      {
        accountId: account.id,
        personId,
        stage,
        providerName,
        status,
        resultSummary: scrub(summary, providers.secrets).slice(0, 500),
        rawResponse: raw === undefined ? undefined : scrub(raw, providers.secrets),
        verdict: verdict ?? null,
      },
      ctx,
    );

  const counts = { createdCount: 0, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0 };
  const close = (status: "completed" | "failed", error?: string) =>
    ownsRun ? repo.finishRun({ id: runId, status, ...counts, ...(error ? { error: error.slice(0, 500) } : {}) }, { actor }) : null;

  try {
    let found;
    try {
      found = await guardedFindPeople(providers.people, account, caps.maxPeoplePerAccount, {
        repo,
        runId,
        actor,
        now: options.now,
        forceRefresh: options.forceRefresh,
        dryRun: providers.dryRun,
      });
    } catch (error) {
      const info = errorInfo(error);
      const discovery = attempt(null, "people_discovery", providers.people.name, "error", info.message, info.raw);
      return { ...base, status: "failed", reason: discovery.resultSummary, runId, run: close("failed", discovery.resultSummary), discovery, enrichmentsUsed: budget.used };
    }

    let candidates = found.people;
    const discovery = attempt(null, "people_discovery", providers.people.name, candidates.length ? "hit" : "miss", `${candidates.length} people found`, found.raw);
    if (candidates.length > caps.maxPeoplePerAccount) {
      const reason = `people cap of ${caps.maxPeoplePerAccount} reached`;
      repo.recordDecision({ entityType: "account", entityId: account.id, action: "cap_reached", outcome: "held", reason, details: { cap: "MAX_PEOPLE_PER_ACCOUNT", limit: caps.maxPeoplePerAccount, returned: candidates.length } }, ctx);
      attempt(null, "people_discovery", providers.people.name, "cap_reached", reason);
      candidates = candidates.slice(0, caps.maxPeoplePerAccount);
    }

    const people: PersonEnrichment[] = [];
    const rejectedPeople: { name: string; reason: string }[] = [];
    const seen = new Set<number>();

    let accountCapLogged = false;
    for (const candidate of candidates) {
      const sourceUrl = normalizeUrl(candidate.source_url);
      const checkedAt = normalizeTimestamp(candidate.checked_at);
      if (!checkedAt) {
        repo.recordRejection("person", "person.create", "checked_at must be an ISO timestamp", ctx, { domain: account.domain });
        counts.rejectedCount++;
        rejectedPeople.push({ name: candidate.name, reason: "checked_at must be an ISO timestamp" });
        continue;
      }
      const profileUrl = normalizeProfileUrl(candidate.profile_url);
      const known = repo.listPeople(account.id);
      const nameKey = normalizeNameKey(candidate.name ?? "");
      const match = known.find((p) => (profileUrl && p.profileUrl === profileUrl) || (nameKey && normalizeNameKey(p.name) === nameKey));
      if (!match && known.length >= caps.maxPeoplePerAccount) {
        const reason = `account already has ${known.length} people (cap ${caps.maxPeoplePerAccount})`;
        if (!accountCapLogged) {
          accountCapLogged = true;
          repo.recordDecision({ entityType: "account", entityId: account.id, action: "cap_reached", outcome: "held", reason, details: { cap: "MAX_PEOPLE_PER_ACCOUNT", limit: caps.maxPeoplePerAccount, existing: known.length } }, ctx);
          attempt(null, "people_discovery", providers.people.name, "cap_reached", reason);
        }
        rejectedPeople.push({ name: candidate.name, reason });
        continue;
      }
      const saved = repo.createPerson(
        {
          accountId: account.id,
          name: candidate.name,
          title: candidate.title,
          profileUrl: match?.profileUrl ?? profileUrl,
          sourceUrl: sourceUrl ?? "",
          checkedAt,
        },
        ctx,
      );
      if (saved.outcome === "created" || saved.outcome === "duplicate" || saved.outcome === "rejected" || saved.outcome === "suppressed") {
        counts[`${saved.outcome}Count`]++;
      }
      if (!saved.record) {
        rejectedPeople.push({ name: candidate.name, reason: saved.reason });
        continue;
      }
      if (seen.has(saved.record.id)) continue;
      seen.add(saved.record.id);

      const refreshed =
        saved.outcome === "duplicate"
          ? repo.refreshPersonSource({ personId: saved.record.id, sourceUrl: sourceUrl!, checkedAt, title: candidate.title, profileUrl }, ctx)
          : null;
      const current = refreshed?.record ?? saved.record;

      const trail: EnrichmentAttempt[] = [];
      const outcome = await enrichPerson(current, account, options, budget, ctx, (...args) => {
        const entry = attempt(current.id, ...args);
        trail.push(entry);
        return entry;
      });
      if (outcome === "suppressed") counts.suppressedCount++;
      const person = repo.getPerson(saved.record.id)!;
      people.push({ person, contactability: repo.getPersonContactability(person.id), trail, outcome });
    }

    return {
      ...base,
      status: "ok",
      reason: `${people.length} people processed`,
      runId,
      run: close("completed"),
      discovery,
      people,
      rejectedPeople,
      enrichmentsUsed: budget.used,
    };
  } catch (error) {
    repo.logFailure(ctx, "run", "enrichment.run", error);
    close("failed");
    throw error;
  }
}

type Log = (stage: EnrichmentStage, provider: string, status: AttemptStatus, summary: string, raw?: unknown, verdict?: VerificationVerdict) => EnrichmentAttempt;

async function enrichPerson(
  person: Person,
  account: Account,
  { repo, providers, forceRefresh, now, dnsResolver, actor }: EnrichOptions,
  budget: EnrichmentBudget,
  ctx: Context,
  log: Log,
): Promise<PersonEnrichment["outcome"]> {
  const guards = { repo, runId: ctx.runId, actor: actor ?? ctx.actor, now, forceRefresh, dryRun: providers.dryRun, dnsResolver };
  if (person.emailVerificationStatus === "valid") {
    log("email_finder", "waterfall", "skipped", "already has a valid email");
    return "skipped";
  }
  if (repo.getPersonContactability(person.id).status === "BLOCKED") {
    log("email_finder", "waterfall", "skipped", "person is suppressed");
    return "suppressed";
  }
  if (budget.used >= budget.limit) {
    const reason = `enrichment cap of ${budget.limit} reached`;
    log("email_finder", "waterfall", "cap_reached", reason);
    repo.recordDecision({ entityType: "person", entityId: person.id, action: "cap_reached", outcome: "held", reason, details: { cap: "MAX_ENRICHMENTS_PER_RUN", limit: budget.limit, used: budget.used } }, ctx);
    return "cap_reached";
  }
  budget.used++;

  let hit: { email: string; source: string; foundAt: string } | null = null;
  if (person.email && person.emailVerificationStatus === "unchecked") {
    if (isSharedInbox(person.email)) {
      log("email_finder", "stored", "skipped", `shared inbox ${person.email} rejected`);
    } else {
      const source = person.emailSource ?? "stored";
      log("email_finder", source, "hit", `verifying stored email ${person.email}`);
      hit = { email: person.email, source, foundAt: person.emailFoundAt ?? nowUtc() };
    }
  }
  for (const finder of hit ? [] : providers.finders) {
    let result;
    try {
      result = await guardedFindEmail(finder, { name: person.name, title: person.title, profileUrl: person.profileUrl }, account.domain, guards);
    } catch (error) {
      const info = errorInfo(error);
      log("email_finder", finder.name, "error", info.message, info.raw);
      continue;
    }
    if (result.optedOut) {
      log("email_finder", finder.name, "skipped", "provider reports this person opted out", result.raw);
      repo.recordDecision({ entityType: "person", entityId: person.id, action: "enrichment.opt_out", outcome: "suppressed", reason: `${finder.name} reports an opt-out` }, ctx);
      return "suppressed";
    }
    if (!result.email?.trim()) {
      log("email_finder", finder.name, "miss", "no email found", result.raw);
      continue;
    }
    const email = normalizeEmail(result.email);
    if (!email) {
      log("email_finder", finder.name, "skipped", "malformed email", result.raw);
      continue;
    }
    if (repo.isEmailSuppressed(email)) {
      log("email_finder", finder.name, "skipped", "email is suppressed");
      repo.recordDecision({ entityType: "person", entityId: person.id, action: "enrichment.email", outcome: "suppressed", reason: "found email is suppressed" }, ctx);
      return "suppressed";
    }
    if (isSharedInbox(email)) {
      log("email_finder", finder.name, "skipped", `shared inbox ${email} rejected`, result.raw);
      continue;
    }
    if (FREE_MAIL.has(emailDomain(email))) {
      log("email_finder", finder.name, "skipped", "personal email provider rejected", result.raw);
      continue;
    }
    if (email === person.droppedEmail) {
      log("email_finder", finder.name, "skipped", `${email} was previously dropped as invalid`, result.raw);
      continue;
    }
    log("email_finder", finder.name, "hit", email, result.raw);
    hit = { email, source: finder.name, foundAt: nowUtc() };
    break;
  }
  if (!hit) return "miss";

  let verdict: VerificationVerdict;
  try {
    const result = await guardedVerifyEmail(providers.verifier, hit.email, guards);
    verdict = VERDICTS.includes(result.status) ? result.status : "unknown";
    if (result.prefilter) {
      log("email_verifier", "prefilter", "skipped", `${hit.email}: ${result.prefilter}`, result.raw, "invalid");
    } else {
      log("email_verifier", result.cached ? "cache" : providers.verifier.name, "hit", `${hit.email}: ${verdict}`, result.raw, verdict);
    }
  } catch (error) {
    const info = errorInfo(error);
    log("email_verifier", providers.verifier.name, "error", info.message, info.raw);
    return "error";
  }

  const saved = repo.setPersonEmail({ personId: person.id, email: hit.email, emailSource: hit.source, emailFoundAt: hit.foundAt, status: verdict }, ctx);
  if (saved.outcome === "suppressed") return "suppressed";
  if (saved.outcome === "rejected") {
    log("email_verifier", providers.verifier.name, "skipped", saved.reason);
    return "skipped";
  }
  return "enriched";
}
