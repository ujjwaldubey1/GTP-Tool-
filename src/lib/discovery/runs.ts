import type { Account, Repository, Run } from "../db";
import { normalizeDomain } from "../domain/normalize";
import { createBudget } from "../providers/config";
import type { AccountRef, DiscoveryReport, OperationReport, ProviderCaps, Providers, RunOptions, SignalReport } from "../providers/types";

export type RunDeps = { repo: Repository; providers: Providers; caps: ProviderCaps; actor: string; now?: Date };

export type RunSummary = {
  run: Run;
  callsUsed: number;
  callsRemaining: number;
  callLimit: number;
};

function tally(reports: OperationReport<unknown>[]) {
  const counts = { createdCount: 0, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0 };
  for (const r of reports) {
    if (r.status === "suppressed") counts.suppressedCount++;
    if (r.status === "rejected") counts.rejectedCount++;
    for (const item of r.items) counts[`${item.outcome}Count`]++;
  }
  return counts;
}

async function withRun<T extends { reports: OperationReport<unknown>[] }>(
  deps: RunDeps,
  details: Record<string, unknown>,
  body: (options: RunOptions) => Promise<T>,
): Promise<T & RunSummary> {
  const { repo, actor, caps } = deps;
  const run = repo.startRun("discovery", { actor }, details);
  const budget = createBudget(caps.maxCallsPerRun);
  const options: RunOptions = { repo, runId: run.id, actor, budget, caps, now: deps.now };
  try {
    const result = await body(options);
    const failed = result.reports.find((r) => r.status === "failed");
    const allFailed = failed && result.reports.every((r) => r.status !== "ok");
    const finished = repo.finishRun(
      {
        id: run.id,
        status: allFailed ? "failed" : "completed",
        ...tally(result.reports),
        ...(allFailed ? { error: failed.reason.slice(0, 500) } : {}),
      },
      { actor },
    );
    return { ...result, run: finished, callsUsed: budget.used, callsRemaining: budget.remaining, callLimit: budget.limit };
  } catch (error) {
    repo.logFailure({ actor, runId: run.id }, "run", "discovery.run", error);
    repo.finishRun({ id: run.id, status: "failed", ...tally([]) }, { actor });
    throw error;
  }
}

export function runDiscovery(deps: RunDeps, query: string) {
  return withRun(deps, { operation: "discover_accounts", query }, async (options) => {
    const discovery = await deps.providers.discovery.discoverAccounts(query, options);
    return { discovery, reports: [discovery] };
  });
}

export function runSignalLookup(deps: RunDeps, accounts: AccountRef[]) {
  return withRun(deps, { operation: "find_signals", accounts: accounts.length }, async (options) => {
    const lookups: { domain: string; report: SignalReport }[] = [];
    const skipped: string[] = [];
    for (const [i, account] of accounts.entries()) {
      const report = await deps.providers.signals.findSignals(account, options);
      if (report.status === "cap_reached") {
        skipped.push(...accounts.slice(i).map((a) => a.domain));
        break;
      }
      lookups.push({ domain: account.domain, report });
    }
    return { lookups, skipped, reports: lookups.map((l) => l.report) };
  });
}

export type TraceResult = {
  target: string;
  discovery: DiscoveryReport | null;
  account: Account | null;
  signals: SignalReport | null;
  stoppedReason: string | null;
};

/** Traces one company: suppression, discovery or reuse, then signals. */
export function traceOne(deps: RunDeps, input: string) {
  const target = input.trim();
  const domain = normalizeDomain(target);
  return withRun(deps, { operation: "trace_one", target }, async (options) => {
    const { repo, providers } = deps;
    const reports: OperationReport<unknown>[] = [];
    const done = (r: Omit<TraceResult, "target">) => ({ ...r, target, reports });

    if (domain && repo.isDomainSuppressed(domain)) {
      const reason = `${domain} is suppressed`;
      repo.recordDecision({ entityType: "account", action: "trace.one", outcome: "suppressed", reason, details: { domain } }, { actor: options.actor, runId: options.runId });
      reports.push({ status: "suppressed", reason, rawLogId: null, items: [] });
      return done({ discovery: null, account: null, signals: null, stoppedReason: reason });
    }

    let account = domain ? repo.getAccountByDomain(domain) : null;
    let discovery: DiscoveryReport | null = null;
    if (!account) {
      discovery = await providers.discovery.discoverAccounts(target, {
        ...options,
        firstOnly: true,
        ...(domain ? { targetDomain: domain } : {}),
      });
      reports.push(discovery);
      account = discovery.items.find((i) => i.record)?.record ?? null;
      if (!account) {
        const reason = discovery.status !== "ok" ? discovery.reason : (discovery.items[0]?.reason ?? "no matching company found");
        return done({ discovery, account: null, signals: null, stoppedReason: reason });
      }
    }

    const signals = await providers.signals.findSignals(account, options);
    reports.push(signals);
    return done({ discovery, account, signals, stoppedReason: signals.status === "ok" ? null : signals.reason });
  });
}
