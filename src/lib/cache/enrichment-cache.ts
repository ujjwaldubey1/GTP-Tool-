import type { Repository } from "../db";
import type { CacheKind } from "../db/schema";
import { nowUtc } from "../domain/normalize";

export type CacheLookupOptions = {
  forceRefresh?: boolean;
  now?: Date;
  ttlDays?: number;
  actor?: string;
};

export function cacheTtlDays(env: Record<string, string | undefined> = process.env): number {
  const raw = env.ENRICHMENT_CACHE_TTL_DAYS?.trim();
  const parsed = raw && /^\d+$/.test(raw) ? Number(raw) : 30;
  return parsed >= 1 ? parsed : 30;
}

export function expiresAtFrom(now: Date, ttlDays = cacheTtlDays()): string {
  return new Date(now.getTime() + ttlDays * 86_400_000).toISOString();
}

export function getCachedLookup<T>(
  repo: Repository,
  cacheKind: CacheKind,
  normalizedKey: string,
  options: CacheLookupOptions = {},
): { hit: true; payload: T; fetchedAt: string; expiresAt: string; providerName: string } | { hit: false } {
  if (options.forceRefresh) return { hit: false };
  const row = repo.getEnrichmentCache(cacheKind, normalizedKey);
  if (!row) return { hit: false };
  const now = (options.now ?? new Date()).toISOString();
  if (row.expiresAt <= now) return { hit: false };
  return { hit: true, payload: row.payloadJson as T, fetchedAt: row.fetchedAt, expiresAt: row.expiresAt, providerName: row.providerName };
}

export function setCachedLookup(
  repo: Repository,
  input: { cacheKind: CacheKind; normalizedKey: string; providerName: string; payload: unknown },
  options: CacheLookupOptions = {},
): void {
  const now = options.now ?? new Date();
  repo.upsertEnrichmentCache(
    {
      cacheKind: input.cacheKind,
      normalizedKey: input.normalizedKey,
      providerName: input.providerName,
      payloadJson: input.payload,
      fetchedAt: now.toISOString(),
      expiresAt: expiresAtFrom(now, options.ttlDays ?? cacheTtlDays()),
    },
    { actor: options.actor ?? "system" },
  );
}

export function purgeExpiredCache(repo: Repository, options: { now?: Date; actor?: string } = {}): number {
  return repo.purgeExpiredCache((options.now ?? new Date()).toISOString(), { actor: options.actor ?? "operator" });
}

export function getCacheStats(workspaceRepo: Repository, now: Date = new Date()): { total: number; fresh: number; expired: number; hitRate: number } {
  const iso = now.toISOString();
  const rows = workspaceRepo.listEnrichmentCache();
  const fresh = rows.filter((row) => row.expiresAt > iso).length;
  const usage = workspaceRepo.listApiUsageLogs();
  const hits = usage.filter((row) => row.outcome === "cache_hit").length;
  const paid = usage.filter((row) => row.outcome === "paid_call").length;
  const denom = hits + paid;
  return { total: rows.length, fresh, expired: rows.length - fresh, hitRate: denom === 0 ? 0 : hits / denom };
}

export { nowUtc };
