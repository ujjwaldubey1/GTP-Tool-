import { getCacheStats, purgeExpiredCache } from "../cache/enrichment-cache";
import type { Repository } from "../db";
import { isEncryptionConfigured, listWorkspaceSecretStatuses, type WorkspaceSecretStatus } from "../security/crypto";
import { getActiveWorkspaceId } from "../workspace/context";
import { getWorkspaceCostSummary, type WorkspaceCostSummary } from "./tracker";

export type SettingsView = {
  encryptionConfigured: boolean;
  keys: WorkspaceSecretStatus[];
  costs: WorkspaceCostSummary;
  cache: { total: number; fresh: number; expired: number; hitRate: number };
};

export function loadSettingsView(repo: Repository, env: Record<string, string | undefined> = process.env): SettingsView {
  return {
    encryptionConfigured: isEncryptionConfigured(env),
    keys: listWorkspaceSecretStatuses(getActiveWorkspaceId(), { repo, env }),
    costs: getWorkspaceCostSummary(repo),
    cache: getCacheStats(repo),
  };
}

export { purgeExpiredCache };
