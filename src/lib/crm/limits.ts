import { CRM_SYNC_LIMITS } from "../domain/constants";

export function maxCrmSyncsPerRun(env: Record<string, string | undefined> = process.env, override?: number): number {
  if (typeof override === "number" && Number.isFinite(override)) {
    return Math.max(0, Math.min(CRM_SYNC_LIMITS.maxPerRunCeiling, Math.floor(override)));
  }
  const raw = Number(env.MAX_CRM_SYNCS_PER_RUN);
  if (!Number.isFinite(raw) || raw <= 0) return CRM_SYNC_LIMITS.defaultMaxPerRun;
  return Math.min(CRM_SYNC_LIMITS.maxPerRunCeiling, Math.floor(raw));
}
