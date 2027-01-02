import { and, desc, eq } from "drizzle-orm";
import type { CrmSyncEntityType, CrmSyncProviderName, CrmSyncStatus, EntityType, Outcome } from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import { getActiveWorkspaceId } from "../workspace/context";
import type { Db, Tx } from "./client";
import type { Context } from "./repository";
import { crmSyncLinks, type CrmSyncLink } from "./schema";

type Log = (event: { outcome: Outcome; entityId?: number | null; details?: Record<string, unknown> }) => void;

export type CrmRepoDeps = {
  db: Db;
  mutate: <T>(ctx: Context, entityType: EntityType, action: string, body: (tx: Tx, log: Log) => T) => T;
};

export type CrmLinkInput = {
  provider: CrmSyncProviderName;
  entityType: CrmSyncEntityType;
  localId: number;
  remoteId: string;
  remoteStage?: string | null;
  status: CrmSyncStatus;
  lastError?: string | null;
};

export function createCrmRepository({ db, mutate }: CrmRepoDeps) {
  const ws = () => getActiveWorkspaceId();

  function getCrmSyncLink(provider: CrmSyncProviderName, entityType: CrmSyncEntityType, localId: number): CrmSyncLink | null {
    return (
      db
        .select()
        .from(crmSyncLinks)
        .where(and(eq(crmSyncLinks.workspaceId, ws()), eq(crmSyncLinks.provider, provider), eq(crmSyncLinks.entityType, entityType), eq(crmSyncLinks.localId, localId)))
        .get() ?? null
    );
  }

  function listCrmSyncLinks(): CrmSyncLink[] {
    return db.select().from(crmSyncLinks).where(eq(crmSyncLinks.workspaceId, ws())).orderBy(desc(crmSyncLinks.id)).all();
  }

  function upsertCrmSyncLink(input: CrmLinkInput, ctx: Context): CrmSyncLink {
    return mutate(ctx, input.entityType === "account" || input.entityType === "person" ? input.entityType : "send", "crm.sync", (tx, log) => {
      const now = nowUtc();
      const existing = tx
        .select()
        .from(crmSyncLinks)
        .where(and(eq(crmSyncLinks.workspaceId, ws()), eq(crmSyncLinks.provider, input.provider), eq(crmSyncLinks.entityType, input.entityType), eq(crmSyncLinks.localId, input.localId)))
        .get();
      const values = {
        remoteId: input.remoteId,
        remoteStage: input.remoteStage === undefined ? existing?.remoteStage ?? null : input.remoteStage,
        status: input.status,
        lastError: input.lastError ?? null,
        lastSyncedAt: now,
      };
      const row = existing
        ? tx.update(crmSyncLinks).set(values).where(eq(crmSyncLinks.id, existing.id)).returning().get()
        : tx
            .insert(crmSyncLinks)
            .values({
              workspaceId: ws(),
              provider: input.provider,
              entityType: input.entityType,
              localId: input.localId,
              createdAt: now,
              ...values,
            })
            .returning()
            .get();
      log({
        outcome: existing ? "updated" : "created",
        entityId: row.id,
        details: { reason: `crm ${input.provider} ${input.entityType} ${input.localId}`, remoteId: row.remoteId, status: row.status, remoteStage: row.remoteStage },
      });
      return row;
    });
  }

  function updateCrmRemoteStage(id: number, remoteStage: string, ctx: Context): CrmSyncLink {
    return mutate(ctx, "account", "crm_stage_pulled", (tx, log) => {
      const row = tx
        .update(crmSyncLinks)
        .set({ remoteStage, lastSyncedAt: nowUtc() })
        .where(and(eq(crmSyncLinks.id, id), eq(crmSyncLinks.workspaceId, ws())))
        .returning()
        .get();
      if (!row) throw new Error("crm sync link not found");
      log({ outcome: "updated", entityId: row.id, details: { reason: `pulled deal stage ${remoteStage}`, remoteId: row.remoteId, remoteStage } });
      return row;
    });
  }

  return { getCrmSyncLink, listCrmSyncLinks, upsertCrmSyncLink, updateCrmRemoteStage };
}
