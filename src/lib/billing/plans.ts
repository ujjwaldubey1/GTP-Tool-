import { getStore, type Repository, type WorkspacePlan } from "../db";
import type { PlanTier } from "../domain/constants";
import { getActiveWorkspaceId } from "../workspace/context";

export type PlanMetric = "enrichment" | "draft" | "send";

export type PlanDefinition = {
  tier: PlanTier;
  monthlyEnrichmentLimit: number;
  monthlyDraftLimit: number;
  monthlySendLimit: number;
  allowLiveSend: boolean;
};

export const PLAN_DEFINITIONS: Record<PlanTier, PlanDefinition> = {
  free: { tier: "free", monthlyEnrichmentLimit: 25, monthlyDraftLimit: 20, monthlySendLimit: 0, allowLiveSend: false },
  byok_pro: { tier: "byok_pro", monthlyEnrichmentLimit: 5000, monthlyDraftLimit: 2000, monthlySendLimit: 600, allowLiveSend: true },
  managed_growth: { tier: "managed_growth", monthlyEnrichmentLimit: 1000, monthlyDraftLimit: 1000, monthlySendLimit: 1000, allowLiveSend: true },
};

export type PlanQuotaResult =
  | { ok: true; plan: WorkspacePlan; used: number; limit: number }
  | { ok: false; code: "plan_quota_exceeded" | "plan_live_send_disabled" | "plan_inactive"; reason: string; plan: WorkspacePlan; used: number; limit: number };

type PlanOptions = { repo?: Repository; actor?: string; now?: Date };

function repoOf(options?: PlanOptions): Repository {
  return options?.repo ?? getStore().repo;
}

function monthStart(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export function ensureWorkspacePlan(workspaceId: string, tier: PlanTier, options: PlanOptions = {}): WorkspacePlan {
  const repo = repoOf(options);
  const existing = repo.getWorkspacePlan(workspaceId);
  if (existing) return existing;
  const def = PLAN_DEFINITIONS[tier];
  return repo.upsertWorkspacePlan(
    {
      workspaceId,
      planTier: def.tier,
      status: "active",
      monthlyEnrichmentLimit: def.monthlyEnrichmentLimit,
      monthlyDraftLimit: def.monthlyDraftLimit,
      monthlySendLimit: def.monthlySendLimit,
      allowLiveSend: def.allowLiveSend,
    },
    { actor: options.actor ?? "system" },
  );
}

export function getWorkspacePlan(workspaceId: string = getActiveWorkspaceId(), options: PlanOptions = {}): WorkspacePlan {
  const repo = repoOf(options);
  return repo.getWorkspacePlan(workspaceId) ?? ensureWorkspacePlan(workspaceId, workspaceId === "default" ? "byok_pro" : "free", options);
}

export function setWorkspacePlan(workspaceId: string, tier: PlanTier, options: PlanOptions = {}): WorkspacePlan {
  const def = PLAN_DEFINITIONS[tier];
  return repoOf(options).upsertWorkspacePlan(
    {
      workspaceId,
      planTier: def.tier,
      status: "active",
      monthlyEnrichmentLimit: def.monthlyEnrichmentLimit,
      monthlyDraftLimit: def.monthlyDraftLimit,
      monthlySendLimit: def.monthlySendLimit,
      allowLiveSend: def.allowLiveSend,
    },
    { actor: options.actor ?? "operator" },
  );
}

function limitFor(plan: WorkspacePlan, metric: PlanMetric): number {
  if (metric === "enrichment") return plan.monthlyEnrichmentLimit;
  if (metric === "draft") return plan.monthlyDraftLimit;
  return plan.monthlySendLimit;
}

export function checkWorkspacePlanQuota(workspaceId: string, metric: PlanMetric, options: PlanOptions = {}): PlanQuotaResult {
  const repo = repoOf(options);
  const plan = getWorkspacePlan(workspaceId, options);
  const used = repo.countMonthlyPlanUsage(workspaceId, metric, monthStart(options.now ?? new Date()));
  const limit = limitFor(plan, metric);

  if (plan.status !== "active") {
    const result: PlanQuotaResult = { ok: false, code: "plan_inactive", reason: "plan_inactive", plan, used, limit };
    repo.recordDecision({ entityType: "run", action: "plan_inactive", outcome: "held", reason: result.reason, details: { workspaceId, metric } }, { actor: options.actor ?? "system" });
    return result;
  }
  if (metric === "send" && !plan.allowLiveSend) {
    const result: PlanQuotaResult = { ok: false, code: "plan_live_send_disabled", reason: "plan_live_send_disabled", plan, used, limit };
    repo.recordDecision({ entityType: "send", action: "plan_live_send_disabled", outcome: "held", reason: result.reason, details: { workspaceId } }, { actor: options.actor ?? "system" });
    return result;
  }
  if (used >= limit) {
    const result: PlanQuotaResult = { ok: false, code: "plan_quota_exceeded", reason: "plan_quota_exceeded", plan, used, limit };
    repo.recordDecision(
      { entityType: "run", action: "plan_quota_exceeded", outcome: "held", reason: result.reason, details: { workspaceId, metric, used, limit } },
      { actor: options.actor ?? "system" },
    );
    return result;
  }
  return { ok: true, plan, used, limit };
}

export function workspacePlanUsage(workspaceId: string, options: PlanOptions = {}) {
  const repo = repoOf(options);
  const plan = getWorkspacePlan(workspaceId, options);
  const start = monthStart(options.now ?? new Date());
  return {
    plan,
    enrichments: { used: repo.countMonthlyPlanUsage(workspaceId, "enrichment", start), limit: plan.monthlyEnrichmentLimit },
    drafts: { used: repo.countMonthlyPlanUsage(workspaceId, "draft", start), limit: plan.monthlyDraftLimit },
    sends: { used: repo.countMonthlyPlanUsage(workspaceId, "send", start), limit: plan.monthlySendLimit },
  };
}
