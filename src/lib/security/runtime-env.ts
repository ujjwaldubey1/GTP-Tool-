import { getStore, type Repository } from "../db";
import { overlayWorkspaceSecrets } from "./crypto";

/** Merge BYOK secrets for the active workspace. Tests that pass an explicit env skip the live store. */
export function resolveProviderEnv(
  env: Record<string, string | undefined> = process.env,
  repo?: Repository,
): Record<string, string | undefined> {
  if (repo) return overlayWorkspaceSecrets(env, { repo, env });
  if (env !== process.env) return { ...env };
  try {
    return overlayWorkspaceSecrets(env, { repo: getStore().repo, env });
  } catch {
    return { ...env };
  }
}
