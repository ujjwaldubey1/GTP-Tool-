import { and, desc, eq, lt } from "drizzle-orm";
import { nowUtc } from "../domain/normalize";
import { getActiveWorkspaceId } from "../workspace/context";
import type { OutboundDeps } from "./outbound";
import type { Context } from "./repository";
import {
  apiUsageLogs,
  enrichmentCache,
  people,
  workspaceSecrets,
  type ApiUsageLog,
  type ApiUsageOutcome,
  type CacheKind,
  type EnrichmentCacheRow,
  type WorkspaceSecretRow,
} from "./schema";

export type ApiUsageInput = {
  runId?: number | null;
  provider: string;
  operation: string;
  outcome: ApiUsageOutcome;
  estimatedCostUsd: number;
  savedCostUsd: number;
};

export function createCostsRepository({ db, mutate }: Pick<OutboundDeps, "db" | "mutate">) {
  const ws = () => getActiveWorkspaceId();

  function getEnrichmentCache(cacheKind: CacheKind, normalizedKey: string): EnrichmentCacheRow | null {
    return (
      db
        .select()
        .from(enrichmentCache)
        .where(and(eq(enrichmentCache.workspaceId, ws()), eq(enrichmentCache.cacheKind, cacheKind), eq(enrichmentCache.normalizedKey, normalizedKey)))
        .get() ?? null
    );
  }

  function upsertEnrichmentCache(
    input: { cacheKind: CacheKind; normalizedKey: string; providerName: string; payloadJson: unknown; fetchedAt: string; expiresAt: string },
    ctx: Context,
  ): EnrichmentCacheRow {
    return mutate(ctx, "run", "cache.store", (tx, log) => {
      const existing = tx
        .select()
        .from(enrichmentCache)
        .where(and(eq(enrichmentCache.workspaceId, ws()), eq(enrichmentCache.cacheKind, input.cacheKind), eq(enrichmentCache.normalizedKey, input.normalizedKey)))
        .get();
      const row = existing
        ? tx
            .update(enrichmentCache)
            .set({
              providerName: input.providerName,
              payloadJson: input.payloadJson,
              fetchedAt: input.fetchedAt,
              expiresAt: input.expiresAt,
            })
            .where(eq(enrichmentCache.id, existing.id))
            .returning()
            .get()
        : tx
            .insert(enrichmentCache)
            .values({ ...input, workspaceId: ws() })
            .returning()
            .get();
      log({
        outcome: existing ? "updated" : "created",
        entityId: row.id,
        details: { reason: "stored enrichment cache", cacheKind: input.cacheKind, key: input.normalizedKey, expiresAt: input.expiresAt },
      });
      return row;
    });
  }

  function purgeExpiredCache(now: string, ctx: Context): number {
    return mutate(ctx, "run", "cache.purge", (tx, log) => {
      const expired = tx
        .select({ id: enrichmentCache.id })
        .from(enrichmentCache)
        .where(and(eq(enrichmentCache.workspaceId, ws()), lt(enrichmentCache.expiresAt, now)))
        .all();
      if (expired.length) {
        tx.delete(enrichmentCache)
          .where(and(eq(enrichmentCache.workspaceId, ws()), lt(enrichmentCache.expiresAt, now)))
          .run();
      }
      log({ outcome: "completed", details: { reason: `purged ${expired.length} expired cache rows`, purged: expired.length } });
      return expired.length;
    });
  }

  function listEnrichmentCache(): EnrichmentCacheRow[] {
    return db.select().from(enrichmentCache).where(eq(enrichmentCache.workspaceId, ws())).all();
  }

  function getWorkspaceSecretRow(workspaceId: string, keyName: string): WorkspaceSecretRow | null {
    return (
      db
        .select()
        .from(workspaceSecrets)
        .where(and(eq(workspaceSecrets.workspaceId, workspaceId), eq(workspaceSecrets.keyName, keyName)))
        .get() ?? null
    );
  }

  function listWorkspaceSecretRows(workspaceId: string): WorkspaceSecretRow[] {
    return db.select().from(workspaceSecrets).where(eq(workspaceSecrets.workspaceId, workspaceId)).all();
  }

  function upsertWorkspaceSecret(input: { workspaceId: string; keyName: string; encryptedValue: string; last4: string }, ctx: Context): WorkspaceSecretRow {
    return mutate(ctx, "brain", "secret.save", (tx, log) => {
      const existing = tx
        .select()
        .from(workspaceSecrets)
        .where(and(eq(workspaceSecrets.workspaceId, input.workspaceId), eq(workspaceSecrets.keyName, input.keyName)))
        .get();
      const updatedAt = nowUtc();
      const row = existing
        ? tx
            .update(workspaceSecrets)
            .set({ encryptedValue: input.encryptedValue, last4: input.last4, updatedAt })
            .where(eq(workspaceSecrets.id, existing.id))
            .returning()
            .get()
        : tx
            .insert(workspaceSecrets)
            .values({ ...input, updatedAt })
            .returning()
            .get();
      log({
        outcome: existing ? "updated" : "created",
        entityId: row.id,
        details: { reason: `saved ${input.keyName}`, keyName: input.keyName, last4: input.last4 },
      });
      return row;
    });
  }

  function deleteWorkspaceSecret(workspaceId: string, keyName: string, ctx: Context): boolean {
    return mutate(ctx, "brain", "secret.clear", (tx, log) => {
      const existing = tx
        .select()
        .from(workspaceSecrets)
        .where(and(eq(workspaceSecrets.workspaceId, workspaceId), eq(workspaceSecrets.keyName, keyName)))
        .get();
      if (existing) tx.delete(workspaceSecrets).where(eq(workspaceSecrets.id, existing.id)).run();
      log({
        outcome: existing ? "updated" : "duplicate",
        entityId: existing?.id ?? null,
        details: { reason: existing ? `cleared ${keyName}` : `${keyName} was not stored`, keyName },
      });
      return !!existing;
    });
  }

  function recordApiUsage(input: ApiUsageInput, ctx: Context): ApiUsageLog {
    return mutate(ctx, "run", "api.usage", (tx, log) => {
      const row = tx
        .insert(apiUsageLogs)
        .values({
          workspaceId: ws(),
          runId: input.runId ?? ctx.runId ?? null,
          provider: input.provider,
          operation: input.operation,
          outcome: input.outcome,
          estimatedCostUsd: input.estimatedCostUsd,
          savedCostUsd: input.savedCostUsd,
          createdAt: nowUtc(),
        })
        .returning()
        .get();
      log({
        outcome: "completed",
        entityId: row.id,
        details: {
          reason: input.outcome,
          provider: input.provider,
          operation: input.operation,
          estimatedCostUsd: input.estimatedCostUsd,
          savedCostUsd: input.savedCostUsd,
        },
      });
      return row;
    });
  }

  function listApiUsageLogs(): ApiUsageLog[] {
    return db.select().from(apiUsageLogs).where(eq(apiUsageLogs.workspaceId, ws())).orderBy(desc(apiUsageLogs.id)).all();
  }

  function countValidLeads(): number {
    return db
      .select({ id: people.id })
      .from(people)
      .where(and(eq(people.workspaceId, ws()), eq(people.emailVerificationStatus, "valid")))
      .all().length;
  }

  return {
    getEnrichmentCache,
    upsertEnrichmentCache,
    purgeExpiredCache,
    listEnrichmentCache,
    getWorkspaceSecretRow,
    listWorkspaceSecretRows,
    upsertWorkspaceSecret,
    deleteWorkspaceSecret,
    recordApiUsage,
    listApiUsageLogs,
    countValidLeads,
  };
}
