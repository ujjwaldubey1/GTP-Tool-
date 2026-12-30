import { getCachedLookup, setCachedLookup } from "../cache/enrichment-cache";
import { exaSearchCostUsd } from "../costs/rates";
import { recordApiUsage } from "../costs/tracker";
import type { Account, Context, Signal } from "../db";
import { EVIDENCE_KINDS, LIMITS, NO_LINK_NO_SIGNAL, SIGNAL_TYPES, type SignalType } from "../domain/constants";
import { normalizeDate, normalizeDomain, normalizeSignalType, normalizeUrl } from "../domain/normalize";
import { buildWhyNow, scoreSignal } from "../scoring/signals";
import type {
  AccountRef,
  DiscoveredAccount,
  DiscoveryOptions,
  DiscoveryProvider,
  DiscoveryReport,
  FoundSignal,
  ItemReport,
  OperationReport,
  ProviderRequest,
  RunOptions,
  SignalOptions,
  SignalProvider,
  SignalReport,
  ValidSignal,
} from "./types";

export const MAX_SIGNALS_PER_LOOKUP = 10;

export function countKeywords(query: string): number {
  return query.trim().split(/\s+/).filter(Boolean).length;
}

export function validateDiscoveryQuery(query: string): string | null {
  const words = countKeywords(query);
  if (words < 4 || words > 8) return `discovery query needs 4-8 keywords, got ${words}`;
  if (query.length > 200) return "discovery query is longer than 200 characters";
  return null;
}

const ctxOf = (o: RunOptions): Context & { runId: number } => ({ actor: o.actor, runId: o.runId });

function report<T>(status: OperationReport<T>["status"], reason: string, rawLogId: number | null = null, items: ItemReport<T>[] = []): OperationReport<T> {
  return { status, reason, rawLogId, items };
}

function scrub<T>(value: T, secrets: string[]): T {
  const active = secrets.filter((s) => s.length >= 4);
  if (active.length === 0) return value;
  let text = JSON.stringify(value ?? null);
  for (const secret of active) text = text.split(secret).join("[redacted]");
  return JSON.parse(text) as T;
}

function errorStatus(error: unknown): number | null {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" && status >= 100 && status <= 599 ? status : null;
}

function describeError(error: unknown): string {
  const status = errorStatus(error);
  const message = error instanceof Error ? error.message : String(error);
  return status ? `HTTP ${status}: ${message}` : message;
}

type CallResult = { ok: true; raw: unknown; rawLogId: number } | { ok: false; status: "cap_reached" | "failed"; reason: string; rawLogId: number | null };

/** The single path for outbound calls: budget first, then call, then store the raw response. */
async function callProvider(provider: string, request: ProviderRequest, options: RunOptions, secrets: string[]): Promise<CallResult> {
  const ctx = ctxOf(options);
  if (!options.budget.tryTake()) {
    const reason = `call cap of ${options.budget.limit} reached`;
    options.repo.recordDecision(
      {
        entityType: "run",
        entityId: options.runId,
        action: "cap_reached",
        outcome: "held",
        reason,
        details: { cap: "MAX_EXA_CALLS_PER_RUN", limit: options.budget.limit, used: options.budget.used, skipped: request.queryOrDomain },
      },
      ctx,
    );
    return { ok: false, status: "cap_reached", reason, rawLogId: null };
  }

  const base = {
    provider,
    endpoint: request.endpoint,
    operation: request.operation,
    queryOrDomain: request.queryOrDomain,
    requestSummary: scrub(request.summary, secrets),
  };
  try {
    const raw = scrub(await request.send(), secrets);
    const log = options.repo.recordRawLog({ ...base, response: raw, httpStatus: 200 }, ctx);
    return { ok: true, raw, rawLogId: log.id };
  } catch (error) {
    const reason = scrub(describeError(error), secrets);
    const log = options.repo.recordRawLog(
      { ...base, response: { error: reason }, httpStatus: errorStatus(error) },
      ctx,
    );
    options.repo.recordDecision(
      {
        entityType: "run",
        entityId: options.runId,
        action: `provider.${request.operation}`,
        outcome: "failed",
        reason,
        details: { provider, target: request.queryOrDomain, rawLogId: log.id },
      },
      ctx,
    );
    return { ok: false, status: "failed", reason, rawLogId: log.id };
  }
}

function parseOrFail<T>(provider: string, operation: string, rawLogId: number, options: RunOptions, parse: () => T): { ok: true; value: T } | { ok: false; reason: string } {
  try {
    return { ok: true, value: parse() };
  } catch (error) {
    const reason = `unreadable ${provider} response: ${describeError(error)}`;
    options.repo.recordDecision(
      { entityType: "run", entityId: options.runId, action: `provider.${operation}`, outcome: "failed", reason, details: { rawLogId } },
      ctxOf(options),
    );
    return { ok: false, reason };
  }
}

export abstract class BaseDiscoveryProvider implements DiscoveryProvider {
  abstract readonly name: string;
  protected secrets: string[] = [];

  protected abstract buildRequest(query: string, limit: number, targetDomain: string | null): ProviderRequest;
  protected abstract parse(raw: unknown): DiscoveredAccount[];

  async discoverAccounts(query: string, options: DiscoveryOptions): Promise<DiscoveryReport> {
    const { repo } = options;
    const ctx = ctxOf(options);
    const target = options.targetDomain ? normalizeDomain(options.targetDomain) : null;

    if (options.targetDomain) {
      if (!target) {
        repo.recordRejection("account", "discovery.run", "invalid domain", ctx, { domain: options.targetDomain });
        return report("rejected", "invalid domain");
      }
      if (repo.isDomainSuppressed(target)) {
        repo.recordDecision({ entityType: "account", action: "discovery.run", outcome: "suppressed", reason: `${target} is suppressed`, details: { domain: target } }, ctx);
        return report("suppressed", `${target} is suppressed`);
      }
    } else {
      const invalid = validateDiscoveryQuery(query);
      if (invalid) {
        repo.recordRejection("run", "discovery.run", invalid, ctx, { query });
        return report("rejected", invalid);
      }
    }

    const cap = options.caps.maxAccountsPerDiscovery;
    const limit = target ? 1 : cap;
    const call = await callProvider(this.name, this.buildRequest(query.trim(), limit, target), options, this.secrets);
    if (!call.ok) return report(call.status, call.reason, call.rawLogId);

    const parsed = parseOrFail(this.name, "discover_accounts", call.rawLogId, options, () => this.parse(call.raw));
    if (!parsed.ok) return report("failed", parsed.reason, call.rawLogId);

    let candidates = parsed.value;
    if (target) candidates = candidates.filter((c) => normalizeDomain(c.website) === target).slice(0, 1);
    if (candidates.length > cap) {
      repo.recordDecision(
        {
          entityType: "run",
          entityId: options.runId,
          action: "cap_reached",
          outcome: "held",
          reason: `discovery cap of ${cap} accounts reached`,
          details: { cap: "MAX_ACCOUNTS_PER_DISCOVERY", limit: cap, returned: candidates.length },
        },
        ctx,
      );
    }
    candidates = candidates.slice(0, limit);

    const items: ItemReport<Account>[] = [];
    for (const c of candidates) {
      const domain = normalizeDomain(c.website);
      const result = repo.createAccount(
        {
          name: c.name,
          website: c.website,
          segment: c.segment?.slice(0, LIMITS.segmentMax) ?? null,
          sourceUrl: c.sourceUrl ?? "",
          sourceDate: c.sourceDate ?? "",
          icpFitScore: c.icpFitScore,
          icpFitReasoning: c.icpFitReasoning?.slice(0, LIMITS.descriptionMax) ?? null,
          rawLogId: call.rawLogId,
        },
        ctx,
        { provider: this.name, rawLogId: call.rawLogId },
      );
      items.push({
        outcome: result.outcome as ItemReport<Account>["outcome"],
        reason: result.reason,
        label: domain ?? c.website,
        sourceUrl: c.sourceUrl,
        date: c.sourceDate,
        record: result.record,
      });
      if (options.firstOnly && result.record) break;
    }
    return report("ok", `${items.length} candidates processed`, call.rawLogId, items);
  }
}

export function validateSignal(signal: FoundSignal, now: Date): { ok: true; value: ValidSignal } | { ok: false; reason: string } {
  const sourceUrl = normalizeUrl(signal.sourceUrl);
  const signalDate = normalizeDate(signal.signalDate, now);
  if (!sourceUrl || !signalDate) return { ok: false, reason: NO_LINK_NO_SIGNAL };
  const signalType = normalizeSignalType(signal.signalType) as SignalType;
  if (!SIGNAL_TYPES.includes(signalType)) return { ok: false, reason: `unknown signal_type "${signal.signalType}"` };
  const description = signal.description.trim();
  if (!description) return { ok: false, reason: "description is required" };
  const evidenceKind = EVIDENCE_KINDS.includes(signal.evidenceKind) ? signal.evidenceKind : "inferred";
  return { ok: true, value: { signalType, description: description.slice(0, LIMITS.descriptionMax), sourceUrl, signalDate, evidenceKind } };
}

export abstract class BaseSignalProvider implements SignalProvider {
  abstract readonly name: string;
  protected secrets: string[] = [];

  protected abstract buildRequest(account: AccountRef, now: Date): ProviderRequest;
  protected abstract parse(raw: unknown): FoundSignal[];

  async findSignals(account: AccountRef, options: SignalOptions): Promise<SignalReport> {
    const { repo } = options;
    const ctx = ctxOf(options);
    const now = options.now ?? new Date();

    if (repo.isDomainSuppressed(account.domain)) {
      const reason = `${account.domain} is suppressed`;
      repo.recordDecision({ entityType: "account", entityId: account.id, action: "signals.lookup", outcome: "suppressed", reason, details: { domain: account.domain } }, ctx);
      return report("suppressed", reason);
    }
    const stored = repo.getAccount(account.id);
    if (!stored || stored.domain !== account.domain) {
      repo.recordRejection("account", "signals.lookup", "account not found", ctx, { domain: account.domain });
      return report("rejected", "account not found");
    }
    if (stored.status === "held" || stored.status === "disqualified") {
      const reason = `account is ${stored.status}`;
      repo.recordRejection("account", "signals.lookup", reason, ctx, { domain: stored.domain });
      return report("rejected", reason);
    }

    const cached = getCachedLookup<FoundSignal[]>(repo, "domain_signals", stored.domain, { forceRefresh: options.forceRefresh, now: options.now, actor: options.actor });
    let found: FoundSignal[];
    let rawLogId: number | null = null;
    if (cached.hit) {
      found = cached.payload;
      recordApiUsage(repo, {
        runId: options.runId,
        provider: this.name,
        operation: "domain_signals",
        outcome: "cache_hit",
        savedCostUsd: exaSearchCostUsd("deep"),
        actor: options.actor,
      });
    } else {
      const call = await callProvider(this.name, this.buildRequest(stored, now), options, this.secrets);
      if (!call.ok) return report(call.status, call.reason, call.rawLogId);

      const parsed = parseOrFail(this.name, "find_signals", call.rawLogId, options, () => this.parse(call.raw));
      if (!parsed.ok) return report("failed", parsed.reason, call.rawLogId);
      found = parsed.value;
      rawLogId = call.rawLogId;
      setCachedLookup(repo, { cacheKind: "domain_signals", normalizedKey: stored.domain, providerName: this.name, payload: found }, { now: options.now, actor: options.actor });
      recordApiUsage(repo, {
        runId: options.runId,
        provider: this.name,
        operation: "domain_signals",
        outcome: "paid_call",
        estimatedCostUsd: exaSearchCostUsd("deep"),
        actor: options.actor,
      });
    }
    if (found.length > MAX_SIGNALS_PER_LOOKUP) {
      repo.recordDecision(
        { entityType: "run", entityId: options.runId, action: "cap_reached", outcome: "held", reason: `signal cap of ${MAX_SIGNALS_PER_LOOKUP} reached`, details: { cap: "MAX_SIGNALS_PER_LOOKUP", limit: MAX_SIGNALS_PER_LOOKUP, returned: found.length } },
        ctx,
      );
      found = found.slice(0, MAX_SIGNALS_PER_LOOKUP);
    }

    const checked = found.map((raw) => ({ raw, result: validateSignal(raw, now) }));
    const keyOf = (s: { sourceUrl: string; signalType: string }) => `${s.signalType}|${s.sourceUrl}`;
    const known = new Set(repo.listSignals(stored.id).map(keyOf));
    for (const { result } of checked) if (result.ok) known.add(keyOf(result.value));

    const items = checked.map(({ raw, result }): ItemReport<Signal> => {
      if (!result.ok) {
        repo.recordRejection("signal", "signal.create", result.reason, ctx, {
          domain: stored.domain,
          provider: this.name,
          rawLogId,
          signalType: raw.signalType,
          sourceUrl: raw.sourceUrl,
          signalDate: raw.signalDate,
        });
        return { outcome: "rejected", reason: result.reason, label: raw.signalType, sourceUrl: raw.sourceUrl, date: raw.signalDate, record: null };
      }
      const s = result.value;
      const score = scoreSignal({
        accountDomain: stored.domain,
        icpFitScore: stored.icpFitScore,
        signalType: s.signalType,
        signalDate: s.signalDate,
        sourceUrl: s.sourceUrl,
        evidenceKind: s.evidenceKind,
        otherSignalCount: known.size - 1,
        now,
      });
      const saved = repo.createSignal(
        { accountId: stored.id, ...s, rawLogId, score: { ...score, whyNow: buildWhyNow(s) } },
        ctx,
      );
      return {
        outcome: saved.outcome as ItemReport<Signal>["outcome"],
        reason: saved.reason,
        label: s.signalType,
        sourceUrl: s.sourceUrl,
        date: s.signalDate,
        record: saved.record,
      };
    });
    return report("ok", `${items.length} signals processed`, rawLogId, items);
  }
}
