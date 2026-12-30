import type { Repository } from "../db";
import type { ApiUsageOutcome } from "../db/schema";

export type ApiUsageRecord = {
  runId?: number | null;
  provider: string;
  operation: string;
  outcome: ApiUsageOutcome;
  estimatedCostUsd?: number;
  savedCostUsd?: number;
  actor?: string;
};

export type ProviderSpend = { provider: string; estimatedCostUsd: number; savedCostUsd: number; paidCalls: number; cacheHits: number; prefilterSaved: number };

export type WorkspaceCostSummary = {
  estimatedCostUsd: number;
  savedCostUsd: number;
  cacheHitRate: number;
  avgCostPerValidLead: number;
  validLeads: number;
  byProvider: ProviderSpend[];
};

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function recordApiUsage(repo: Repository, input: ApiUsageRecord): void {
  repo.recordApiUsage(
    {
      runId: input.runId ?? null,
      provider: input.provider,
      operation: input.operation,
      outcome: input.outcome,
      estimatedCostUsd: input.estimatedCostUsd ?? 0,
      savedCostUsd: input.savedCostUsd ?? 0,
    },
    { actor: input.actor ?? "system", runId: input.runId ?? null },
  );
}

export function getWorkspaceCostSummary(repo: Repository): WorkspaceCostSummary {
  const rows = repo.listApiUsageLogs();
  const byProvider = new Map<string, ProviderSpend>();
  let estimated = 0;
  let saved = 0;
  let hits = 0;
  let paid = 0;
  for (const row of rows) {
    estimated += row.estimatedCostUsd;
    saved += row.savedCostUsd;
    if (row.outcome === "cache_hit") hits++;
    if (row.outcome === "paid_call") paid++;
    const current = byProvider.get(row.provider) ?? {
      provider: row.provider,
      estimatedCostUsd: 0,
      savedCostUsd: 0,
      paidCalls: 0,
      cacheHits: 0,
      prefilterSaved: 0,
    };
    current.estimatedCostUsd += row.estimatedCostUsd;
    current.savedCostUsd += row.savedCostUsd;
    if (row.outcome === "paid_call") current.paidCalls++;
    if (row.outcome === "cache_hit") current.cacheHits++;
    if (row.outcome === "prefilter_saved") current.prefilterSaved++;
    byProvider.set(row.provider, current);
  }
  const validLeads = repo.countValidLeads();
  const denom = hits + paid;
  return {
    estimatedCostUsd: round4(estimated),
    savedCostUsd: round4(saved),
    cacheHitRate: denom === 0 ? 0 : hits / denom,
    avgCostPerValidLead: validLeads === 0 ? 0 : round4(estimated / validLeads),
    validLeads,
    byProvider: [...byProvider.values()].map((row) => ({
      ...row,
      estimatedCostUsd: round4(row.estimatedCostUsd),
      savedCostUsd: round4(row.savedCostUsd),
    })),
  };
}
