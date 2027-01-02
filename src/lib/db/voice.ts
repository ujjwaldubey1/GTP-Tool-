import { and, desc, eq } from "drizzle-orm";
import { nowUtc } from "../domain/normalize";
import type { CtaStyle, StylePreset, VoiceExampleKind } from "../domain/constants";
import { getActiveWorkspaceId } from "../workspace/context";
import type { OutboundDeps } from "./outbound";
import type { Context } from "./repository";
import { voiceExamples, workspaceVoiceSettings, type VoiceExampleRow, type WorkspaceVoiceSettingsRow } from "./schema";

export type VoiceSettingsInput = {
  activePreset: StylePreset;
  ctaStyle: CtaStyle;
  lowercaseSubject: boolean;
  noExclamationMarks: boolean;
  maxWords: number;
  maxSentences: number;
  customDirectives: string[];
  extraBannedPhrases: string[];
};

export type VoiceExampleInput = {
  kind: VoiceExampleKind;
  stylePreset: StylePreset;
  subject: string;
  body: string;
  reason: string;
  sourceDraftId?: number | null;
  sourceReplyOutcome?: string | null;
};

export function createVoiceRepository({ db, mutate }: Pick<OutboundDeps, "db" | "mutate">) {
  const ws = () => getActiveWorkspaceId();

  function getWorkspaceVoiceSettingsRow(workspaceId = ws()): WorkspaceVoiceSettingsRow | null {
    return db.select().from(workspaceVoiceSettings).where(eq(workspaceVoiceSettings.workspaceId, workspaceId)).get() ?? null;
  }

  function upsertWorkspaceVoiceSettings(workspaceId: string, input: VoiceSettingsInput, ctx: Context): WorkspaceVoiceSettingsRow {
    return mutate(ctx, "draft", "voice.settings", (tx, log) => {
      const existing = tx.select().from(workspaceVoiceSettings).where(eq(workspaceVoiceSettings.workspaceId, workspaceId)).get();
      const values = {
        workspaceId,
        activePreset: input.activePreset,
        ctaStyle: input.ctaStyle,
        lowercaseSubject: input.lowercaseSubject,
        noExclamationMarks: input.noExclamationMarks,
        maxWords: input.maxWords,
        maxSentences: input.maxSentences,
        customDirectives: input.customDirectives,
        extraBannedPhrases: input.extraBannedPhrases,
        updatedAt: nowUtc(),
      };
      const row = existing
        ? tx.update(workspaceVoiceSettings).set(values).where(eq(workspaceVoiceSettings.workspaceId, workspaceId)).returning().get()
        : tx.insert(workspaceVoiceSettings).values(values).returning().get();
      log({
        outcome: existing ? "updated" : "created",
        details: { reason: "updated workspace writing style", workspaceId, activePreset: input.activePreset, maxWords: input.maxWords },
      });
      return row;
    });
  }

  function listVoiceExamples(workspaceId = ws()): VoiceExampleRow[] {
    return db
      .select()
      .from(voiceExamples)
      .where(eq(voiceExamples.workspaceId, workspaceId))
      .orderBy(desc(voiceExamples.createdAt), desc(voiceExamples.id))
      .all();
  }

  function findVoiceExampleByDraft(kind: VoiceExampleKind, sourceDraftId: number, workspaceId = ws()): VoiceExampleRow | null {
    return (
      db
        .select()
        .from(voiceExamples)
        .where(and(eq(voiceExamples.workspaceId, workspaceId), eq(voiceExamples.kind, kind), eq(voiceExamples.sourceDraftId, sourceDraftId)))
        .get() ?? null
    );
  }

  function insertVoiceExample(workspaceId: string, input: VoiceExampleInput, ctx: Context): VoiceExampleRow {
    return mutate(ctx, "draft", "voice.example.save", (tx, log) => {
      const row = tx
        .insert(voiceExamples)
        .values({
          workspaceId,
          kind: input.kind,
          stylePreset: input.stylePreset,
          subject: input.subject,
          body: input.body,
          reason: input.reason,
          sourceDraftId: input.sourceDraftId ?? null,
          sourceReplyOutcome: input.sourceReplyOutcome ?? null,
          createdAt: nowUtc(),
        })
        .returning()
        .get();
      log({
        outcome: "created",
        entityId: row.id,
        details: { reason: `saved ${input.kind} voice example`, kind: input.kind, sourceDraftId: input.sourceDraftId ?? null },
      });
      return row;
    });
  }

  function deleteVoiceExampleRow(workspaceId: string, id: number, ctx: Context): boolean {
    return mutate(ctx, "draft", "voice.example.delete", (tx, log) => {
      const existing = tx
        .select()
        .from(voiceExamples)
        .where(and(eq(voiceExamples.workspaceId, workspaceId), eq(voiceExamples.id, id)))
        .get();
      if (!existing) {
        log({ outcome: "rejected", details: { reason: "voice example not found", id } });
        return false;
      }
      tx.delete(voiceExamples).where(and(eq(voiceExamples.workspaceId, workspaceId), eq(voiceExamples.id, id))).run();
      log({ outcome: "updated", entityId: id, details: { reason: "deleted voice example", kind: existing.kind } });
      return true;
    });
  }

  return {
    getWorkspaceVoiceSettingsRow,
    upsertWorkspaceVoiceSettings,
    listVoiceExamples,
    findVoiceExampleByDraft,
    insertVoiceExample,
    deleteVoiceExampleRow,
  };
}
