import { inspectBrain } from "../brain/loader";
import { getStore, type Repository } from "../db";
import { getDbDialect, type DbDialect } from "../db/dialect";
import { isLiveSendEnabled } from "../outbound/providers";
import { isEncryptionConfigured, listWorkspaceSecretStatuses, overlayWorkspaceSecrets, providerSource } from "../security/crypto";
import { BYOK_KEY_NAMES } from "../security/keys";
import { getActiveWorkspaceId } from "../workspace/context";
import { isAuthEnabled } from "../auth/config";

export type ProviderActiveSource = "byok" | "env" | "dry-run";

export type HealthReport = {
  status: "ok" | "degraded";
  checkedAt: string;
  db: { reachable: boolean };
  dbDialect: DbDialect;
  hubspot: boolean;
  attio: boolean;
  authEnabled: boolean;
  brain: { valid: boolean; validFiles: number; totalFiles: number; invalidFiles: string[] };
  liveSend: boolean;
  encryptionConfigured: boolean;
  providerSources: Record<(typeof BYOK_KEY_NAMES)[number], ProviderActiveSource>;
  integrations: {
    exaConfigured: boolean;
    hunterConfigured: boolean;
    zerobounceConfigured: boolean;
    llmConfigured: boolean;
    webhookSecretConfigured: boolean;
    cronSecretConfigured: boolean;
    slackConfigured: boolean;
  };
};

export function checkHealth(options: { repo?: Repository; brainDir?: string; env?: Record<string, string | undefined> } = {}): HealthReport {
  let repo: Repository | undefined = options.repo;
  try {
    repo ??= getStore().repo;
  } catch {
    repo = options.repo;
  }
  const baseEnv = options.env ?? process.env;
  const env = repo ? overlayWorkspaceSecrets(baseEnv, { repo, env: baseEnv }) : baseEnv;
  const has = (name: string) => !!env[name]?.trim();
  const statuses = repo ? listWorkspaceSecretStatuses(getActiveWorkspaceId(), { repo, env: baseEnv }) : [];
  const providerSources = Object.fromEntries(
    BYOK_KEY_NAMES.map((keyName) => {
      const status = statuses.find((row) => row.keyName === keyName);
      return [keyName, status ? providerSource(status) : has(keyName) ? (baseEnv[keyName]?.trim() ? "env" : "byok") : "dry-run"];
    }),
  ) as HealthReport["providerSources"];

  let reachable = false;
  try {
    reachable = (options.repo ?? getStore().repo).pingDatabase();
  } catch {
    reachable = false;
  }

  let files: { filename: string; errors: string[] }[] = [];
  try {
    files = inspectBrain({ dir: options.brainDir });
  } catch {
    files = [];
  }
  const invalidFiles = files.filter((f) => f.errors.length > 0).map((f) => f.filename);
  const valid = files.length === 6 && invalidFiles.length === 0;

  return {
    status: reachable && valid ? "ok" : "degraded",
    checkedAt: new Date().toISOString(),
    db: { reachable },
    dbDialect: getDbDialect(baseEnv),
    hubspot: has("HUBSPOT_ACCESS_TOKEN"),
    attio: has("ATTIO_API_KEY"),
    authEnabled: isAuthEnabled(baseEnv),
    brain: { valid, validFiles: files.length - invalidFiles.length, totalFiles: 6, invalidFiles },
    liveSend: isLiveSendEnabled(env),
    encryptionConfigured: isEncryptionConfigured(baseEnv),
    providerSources,
    integrations: {
      exaConfigured: has("EXA_API_KEY"),
      hunterConfigured: has("HUNTER_API_KEY"),
      zerobounceConfigured: has("ZEROBOUNCE_API_KEY"),
      llmConfigured: has("ANTHROPIC_API_KEY") || has("OPENAI_API_KEY"),
      webhookSecretConfigured: has("EXA_MONITOR_WEBHOOK_SECRET"),
      cronSecretConfigured: has("CRON_SECRET"),
      slackConfigured: has("SLACK_INBOUND_WEBHOOK_URL"),
    },
  };
}
