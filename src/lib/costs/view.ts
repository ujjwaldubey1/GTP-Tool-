import { getCacheStats, purgeExpiredCache } from "../cache/enrichment-cache";
import type { Repository } from "../db";
import { isEncryptionConfigured, listWorkspaceSecretStatuses, type WorkspaceSecretStatus } from "../security/crypto";
import { getActiveWorkspaceId } from "../workspace/context";
import { getWorkspaceCostSummary, type WorkspaceCostSummary } from "./tracker";
import { workspacePlanUsage } from "../billing/plans";
import { getBillingProvider } from "../billing/providers";

export type SettingsView = {
  encryptionConfigured: boolean;
  keys: WorkspaceSecretStatus[];
  costs: WorkspaceCostSummary;
  cache: { total: number; fresh: number; expired: number; hitRate: number };
  billing: ReturnType<typeof workspacePlanUsage> & { provider: "dry_run" | "stripe" };
};

export function loadSettingsView(repo: Repository, env: Record<string, string | undefined> = process.env): SettingsView {
  return {
    encryptionConfigured: isEncryptionConfigured(env),
    keys: listWorkspaceSecretStatuses(getActiveWorkspaceId(), { repo, env }),
    costs: getWorkspaceCostSummary(repo),
    cache: getCacheStats(repo),
    billing: { ...workspacePlanUsage(getActiveWorkspaceId(), { repo }), provider: getBillingProvider(env).name },
  };
}

export { purgeExpiredCache };
