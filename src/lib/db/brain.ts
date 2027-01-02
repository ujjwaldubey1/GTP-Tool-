import { and, desc, eq } from "drizzle-orm";
import type { BrainFileName } from "../brain/files";
import type { EntityType, Outcome } from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import type { Db, Tx } from "./client";
import type { Context } from "./repository";
import { brainDocumentRevisions, brainDocuments, type BrainDocument, type BrainDocumentRevision } from "./schema";

type Log = (event: { outcome: Outcome; entityId?: number | null; details?: Record<string, unknown> }) => void;

export type BrainRepoDeps = {
  db: Db;
  mutate: <T>(ctx: Context, entityType: EntityType, action: string, body: (tx: Tx, log: Log) => T) => T;
};

export function createBrainRepository({ db, mutate }: BrainRepoDeps) {
  function getBrainDocument(workspaceId: string, filename: BrainFileName): BrainDocument | null {
    return (
      db
        .select()
        .from(brainDocuments)
        .where(and(eq(brainDocuments.workspaceId, workspaceId), eq(brainDocuments.filename, filename)))
        .get() ?? null
    );
  }

  function listBrainDocuments(workspaceId: string): BrainDocument[] {
    return db.select().from(brainDocuments).where(eq(brainDocuments.workspaceId, workspaceId)).all();
  }

  function listBrainDocumentRevisions(workspaceId: string, filename: BrainFileName): BrainDocumentRevision[] {
    return db
      .select()
      .from(brainDocumentRevisions)
      .where(and(eq(brainDocumentRevisions.workspaceId, workspaceId), eq(brainDocumentRevisions.filename, filename)))
      .orderBy(desc(brainDocumentRevisions.version))
      .all();
  }

  function saveBrainDocument(
    input: { workspaceId: string; filename: BrainFileName; content: string; diffSummary: string },
    ctx: Context,
  ): BrainDocument {
    return mutate(ctx, "brain", "brain_document_saved", (tx, log) => {
      const existing = tx
        .select()
        .from(brainDocuments)
        .where(and(eq(brainDocuments.workspaceId, input.workspaceId), eq(brainDocuments.filename, input.filename)))
        .get();
      const now = nowUtc();
      const version = (existing?.version ?? 0) + 1;
      const record = existing
        ? tx
            .update(brainDocuments)
            .set({ content: input.content, version, updatedBy: ctx.actor, updatedAt: now })
            .where(eq(brainDocuments.id, existing.id))
            .returning()
            .get()
        : tx
            .insert(brainDocuments)
            .values({
              workspaceId: input.workspaceId,
              filename: input.filename,
              content: input.content,
              version: 1,
              updatedBy: ctx.actor,
              updatedAt: now,
            })
            .returning()
            .get();
      tx.insert(brainDocumentRevisions)
        .values({
          workspaceId: input.workspaceId,
          filename: input.filename,
          version: record.version,
          content: input.content,
          diffSummary: input.diffSummary,
          updatedBy: ctx.actor,
          createdAt: now,
        })
        .run();
      log({ outcome: existing ? "updated" : "created", entityId: record.id, details: { filename: input.filename, version: record.version } });
      return record;
    });
  }

  return { getBrainDocument, listBrainDocuments, listBrainDocumentRevisions, saveBrainDocument };
}
