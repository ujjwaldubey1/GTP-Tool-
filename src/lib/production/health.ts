import { inspectBrain } from "../brain/loader";
import { getStore, type Repository } from "../db";
import { isLiveSendEnabled } from "../outbound/providers";

export type HealthReport = {
  status: "ok" | "degraded";
  checkedAt: string;
  db: { reachable: boolean };
  brain: { valid: boolean; validFiles: number; totalFiles: number; invalidFiles: string[] };
  liveSend: boolean;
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
  const env = options.env ?? process.env;
  const has = (name: string) => !!env[name]?.trim();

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
    brain: { valid, validFiles: files.length - invalidFiles.length, totalFiles: 6, invalidFiles },
    liveSend: isLiveSendEnabled(env),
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
