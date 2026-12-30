import type { Repository } from "../db";
import { getCachedLookup, setCachedLookup } from "../cache/enrichment-cache";
import { finderCostUsd, verifierCostUsd, exaSearchCostUsd } from "../costs/rates";
import { recordApiUsage } from "../costs/tracker";
import { normalizeEmail, normalizeNameKey } from "../domain/normalize";
import type { EmailFinderProvider, EmailVerifierProvider, EmailVerifierResult, PeopleDiscoveryProvider, PeopleDiscoveryResult, VerificationVerdict } from "../providers/enrichment-types";
import type { AccountRef } from "../providers/types";
import type { DnsResolver } from "./prefilter";
import { preVerifyEmail } from "./prefilter";

export type GuardContext = {
  repo: Repository;
  runId?: number | null;
  actor?: string;
  now?: Date;
  forceRefresh?: boolean;
  dryRun?: boolean;
  dnsResolver?: DnsResolver;
};

const VERDICTS: VerificationVerdict[] = ["valid", "catch_all", "invalid", "unknown"];

export async function guardedFindPeople(
  people: PeopleDiscoveryProvider,
  account: AccountRef,
  maxPeople: number,
  ctx: GuardContext,
): Promise<PeopleDiscoveryResult> {
  const cached = ctx.dryRun ? { hit: false as const } : getCachedLookup<PeopleDiscoveryResult>(ctx.repo, "domain_people", account.domain, ctx);
  if (cached.hit) {
    recordApiUsage(ctx.repo, {
      runId: ctx.runId,
      provider: people.name,
      operation: "domain_people",
      outcome: "cache_hit",
      savedCostUsd: exaSearchCostUsd("deep"),
      actor: ctx.actor,
    });
    return cached.payload;
  }
  const result = await people.findPeople(account, { maxPeople });
  if (!ctx.dryRun) {
    setCachedLookup(ctx.repo, { cacheKind: "domain_people", normalizedKey: account.domain, providerName: people.name, payload: { people: result.people, raw: {} } }, ctx);
  }
  recordApiUsage(ctx.repo, {
    runId: ctx.runId,
    provider: people.name,
    operation: "domain_people",
    outcome: ctx.dryRun ? "dry_run" : "paid_call",
    estimatedCostUsd: ctx.dryRun ? 0 : exaSearchCostUsd("deep"),
    actor: ctx.actor,
  });
  return result;
}

export async function guardedFindEmail(
  finder: EmailFinderProvider,
  person: { name: string; title: string | null; profileUrl: string | null },
  domain: string,
  ctx: GuardContext,
) {
  const key = `${finder.name}|${domain}|${normalizeNameKey(person.name) ?? person.name.toLowerCase()}`;
  const cached = ctx.dryRun ? { hit: false as const } : getCachedLookup<{ email: string | null; optedOut?: boolean }>(ctx.repo, "email_finder", key, ctx);
  if (cached.hit) {
    recordApiUsage(ctx.repo, {
      runId: ctx.runId,
      provider: finder.name,
      operation: "email_finder",
      outcome: "cache_hit",
      savedCostUsd: finderCostUsd(finder.name, !!cached.payload.email),
      actor: ctx.actor,
    });
    return { email: cached.payload.email, optedOut: cached.payload.optedOut, raw: { cached: true, fetchedAt: cached.fetchedAt } };
  }
  const result = await finder.findEmail(person, domain);
  if (!ctx.dryRun) {
    setCachedLookup(
      ctx.repo,
      { cacheKind: "email_finder", normalizedKey: key, providerName: finder.name, payload: { email: result.email, optedOut: result.optedOut ?? false } },
      ctx,
    );
  }
  recordApiUsage(ctx.repo, {
    runId: ctx.runId,
    provider: finder.name,
    operation: "email_finder",
    outcome: ctx.dryRun ? "dry_run" : "paid_call",
    estimatedCostUsd: ctx.dryRun ? 0 : finderCostUsd(finder.name, !!result.email),
    actor: ctx.actor,
  });
  return result;
}

export async function guardedVerifyEmail(
  verifier: EmailVerifierProvider,
  email: string,
  ctx: GuardContext,
): Promise<EmailVerifierResult & { prefilter?: string; cached?: boolean }> {
  const gate = await preVerifyEmail(email, { dnsResolver: ctx.dnsResolver, skipMx: !!ctx.dryRun && !ctx.dnsResolver });
  const normalized = gate.email ?? normalizeEmail(email) ?? email;
  const saved = verifierCostUsd(verifier.name);

  if (gate.drop) {
    recordApiUsage(ctx.repo, {
      runId: ctx.runId,
      provider: verifier.name,
      operation: "prefilter_rejected",
      outcome: "prefilter_saved",
      savedCostUsd: saved,
      actor: ctx.actor,
    });
    return { status: "invalid", raw: { prefilter: gate.decision, reason: gate.reason }, prefilter: gate.decision };
  }

  if (gate.decision === "INCONCLUSIVE") {
    ctx.repo.recordDecision(
      { entityType: "person", action: "prefilter_dns_timeout", outcome: "held", reason: "prefilter_dns_timeout", details: { email: normalized } },
      { actor: ctx.actor ?? "system", runId: ctx.runId },
    );
  }

  const cached = ctx.dryRun ? { hit: false as const } : getCachedLookup<{ status: VerificationVerdict }>(ctx.repo, "email_verify", normalized, ctx);
  if (cached.hit && VERDICTS.includes(cached.payload.status)) {
    recordApiUsage(ctx.repo, {
      runId: ctx.runId,
      provider: verifier.name,
      operation: "email_verify",
      outcome: "cache_hit",
      savedCostUsd: saved,
      actor: ctx.actor,
    });
    return { status: cached.payload.status, raw: { cached: true, fetchedAt: cached.fetchedAt }, cached: true };
  }

  const result = await verifier.verifyEmail(normalized);
  const status = VERDICTS.includes(result.status) ? result.status : "unknown";
  if (!ctx.dryRun) {
    setCachedLookup(ctx.repo, { cacheKind: "email_verify", normalizedKey: normalized, providerName: verifier.name, payload: { status } }, ctx);
  }
  recordApiUsage(ctx.repo, {
    runId: ctx.runId,
    provider: verifier.name,
    operation: "email_verify",
    outcome: ctx.dryRun ? "dry_run" : "paid_call",
    estimatedCostUsd: ctx.dryRun ? 0 : saved,
    actor: ctx.actor,
  });
  return { status, raw: result.raw };
}
