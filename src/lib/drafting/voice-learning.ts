import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { brainDir, loadBrain, saveBrainFile } from "../brain/loader";
import { MAX_BRAIN_FILE_BYTES, parseBrainFile } from "../brain/schemas";
import { getStore, type Draft, type Repository } from "../db";
import { STYLE_PRESETS, VOICE_EXAMPLE_KINDS, type StylePreset, type VoiceExampleKind } from "../domain/constants";
import { getActiveWorkspaceId } from "../workspace/context";
import {
  defaultVoiceSettings,
  workspaceVoiceSettingsSchema,
  type WorkspaceVoiceSettings,
  type WorkspaceVoiceSettingsInput,
} from "./styles";

export type VoiceExample = {
  id: number;
  workspaceId: string;
  kind: VoiceExampleKind;
  stylePreset: StylePreset;
  subject: string;
  body: string;
  reason: string;
  sourceDraftId: number | null;
  sourceReplyOutcome: string | null;
  createdAt: string;
};

export type VoiceExampleInput = {
  kind: VoiceExampleKind;
  stylePreset?: StylePreset;
  subject: string;
  body: string;
  reason?: string;
  sourceDraftId?: number | null;
  sourceReplyOutcome?: string | null;
};

export type VoiceOptions = {
  repo?: Repository;
  actor?: string;
  dir?: string;
  workspaceId?: string;
};

export class VoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VoiceError";
  }
}

function repoOf(options: VoiceOptions): Repository {
  return options.repo ?? getStore().repo;
}

function actorOf(options: VoiceOptions): string {
  return options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
}

function workspaceOf(options: VoiceOptions): string {
  return options.workspaceId ?? getActiveWorkspaceId();
}

function fromRow(row: {
  workspaceId: string;
  activePreset: StylePreset;
  ctaStyle: WorkspaceVoiceSettings["ctaStyle"];
  lowercaseSubject: boolean;
  noExclamationMarks: boolean;
  maxWords: number;
  maxSentences: number;
  customDirectives: string[];
  extraBannedPhrases: string[];
  updatedAt: string;
}): WorkspaceVoiceSettings {
  return {
    workspaceId: row.workspaceId,
    activePreset: row.activePreset,
    ctaStyle: row.ctaStyle,
    lowercaseSubject: !!row.lowercaseSubject,
    noExclamationMarks: !!row.noExclamationMarks,
    maxWords: row.maxWords,
    maxSentences: row.maxSentences,
    customDirectives: [...row.customDirectives],
    extraBannedPhrases: [...row.extraBannedPhrases],
    updatedAt: row.updatedAt,
  };
}

function fromExample(row: {
  id: number;
  workspaceId: string;
  kind: VoiceExampleKind;
  stylePreset: StylePreset;
  subject: string;
  body: string;
  reason: string;
  sourceDraftId: number | null;
  sourceReplyOutcome: string | null;
  createdAt: string;
}): VoiceExample {
  return { ...row };
}

export function getWorkspaceVoiceSettings(workspaceId: string, options: VoiceOptions = {}): WorkspaceVoiceSettings {
  const row = repoOf(options).getWorkspaceVoiceSettingsRow(workspaceId);
  return row ? fromRow(row) : defaultVoiceSettings(workspaceId);
}

export function updateWorkspaceVoiceSettings(workspaceId: string, input: WorkspaceVoiceSettingsInput, options: VoiceOptions = {}): WorkspaceVoiceSettings {
  const parsed = workspaceVoiceSettingsSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new VoiceError(`${issue?.path.join(".") || "settings"}: ${issue?.message ?? "invalid"}`);
  }
  const current = getWorkspaceVoiceSettings(workspaceId, options);
  const next = {
    activePreset: parsed.data.activePreset ?? current.activePreset,
    ctaStyle: parsed.data.ctaStyle ?? current.ctaStyle,
    lowercaseSubject: parsed.data.lowercaseSubject ?? current.lowercaseSubject,
    noExclamationMarks: parsed.data.noExclamationMarks ?? current.noExclamationMarks,
    maxWords: parsed.data.maxWords ?? current.maxWords,
    maxSentences: parsed.data.maxSentences ?? current.maxSentences,
    customDirectives: parsed.data.customDirectives ?? current.customDirectives,
    extraBannedPhrases: parsed.data.extraBannedPhrases ?? current.extraBannedPhrases,
  };
  return fromRow(repoOf(options).upsertWorkspaceVoiceSettings(workspaceId, next, { actor: actorOf(options) }));
}

export function listVoiceExamples(workspaceId: string, options: VoiceOptions = {}): VoiceExample[] {
  return repoOf(options).listVoiceExamples(workspaceId).map(fromExample);
}

export function saveVoiceExample(workspaceId: string, input: VoiceExampleInput, options: VoiceOptions = {}): VoiceExample {
  if (!VOICE_EXAMPLE_KINDS.includes(input.kind)) throw new VoiceError("kind must be winning or rejected");
  const subject = input.subject.trim().slice(0, 500);
  const body = input.body.trim().slice(0, 5000);
  if (!subject || !body) throw new VoiceError("subject and body are required");
  const reason = (input.reason ?? (input.kind === "winning" ? "saved as winning example" : "")).trim().slice(0, 500);
  if (!reason) throw new VoiceError("rejected examples need a reason");
  const settings = getWorkspaceVoiceSettings(workspaceId, options);
  const stylePreset = input.stylePreset ?? settings.activePreset;
  if (!STYLE_PRESETS.includes(stylePreset)) throw new VoiceError("unknown style preset");
  const repo = repoOf(options);
  if (input.sourceDraftId) {
    const existing = repo.findVoiceExampleByDraft(input.kind, input.sourceDraftId, workspaceId);
    if (existing) return fromExample(existing);
  }
  return fromExample(
    repo.insertVoiceExample(
      workspaceId,
      {
        kind: input.kind,
        stylePreset,
        subject,
        body,
        reason,
        sourceDraftId: input.sourceDraftId ?? null,
        sourceReplyOutcome: input.sourceReplyOutcome ?? null,
      },
      { actor: actorOf(options) },
    ),
  );
}

export function deleteVoiceExample(workspaceId: string, id: number, options: VoiceOptions = {}): boolean {
  return repoOf(options).deleteVoiceExampleRow(workspaceId, id, { actor: actorOf(options) });
}

function exampleLine(example: VoiceExample): string {
  const subject = example.subject.replace(/\s+/g, " ").trim();
  const body = example.body.replace(/\s+/g, " ").trim();
  const reason = example.reason.replace(/\s+/g, " ").trim();
  return `[${example.stylePreset}] ${subject} | ${body} | reason: ${reason}`.slice(0, 800);
}

function splitVoiceFile(content: string): { frontmatter: string; body: string } {
  const normalized = content.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(normalized);
  if (!match) throw new VoiceError("voice.md is missing YAML frontmatter");
  return { frontmatter: match[1], body: match[2] };
}

/** Rewrites the Winning/Rejected examples in this workspace's voice.md after schema validation. */
export function syncVoiceExamplesToBrain(workspaceId: string, options: VoiceOptions = {}): { winning: number; rejected: number; changed: boolean } {
  const repo = repoOf(options);
  const actor = actorOf(options);
  const dir = options.dir ? path.resolve(/*turbopackIgnore: true*/ options.dir) : brainDir(undefined, workspaceId);
  const examples = listVoiceExamples(workspaceId, { ...options, repo });
  const winning = examples.filter((e) => e.kind === "winning").map(exampleLine);
  const rejected = examples.filter((e) => e.kind === "rejected").map(exampleLine);

  let previous: string;
  try {
    previous = fs.readFileSync(path.join(dir, "voice.md"), "utf8").replace(/\r\n/g, "\n");
  } catch {
    throw new VoiceError("voice.md could not be read");
  }
  const { frontmatter, body } = splitVoiceFile(previous);
  let data: Record<string, unknown>;
  try {
    data = parseYaml(frontmatter, { maxAliasCount: 0, uniqueKeys: true }) as Record<string, unknown>;
  } catch {
    throw new VoiceError("voice.md YAML could not be parsed");
  }

  const build = (win: string[], rej: string[]) => {
    const nextData = { ...data, examples: { winning: win, rejected: rej } };
    const dumped = stringifyYaml(nextData, { lineWidth: 0 }).replace(/\n$/, "");
    return `---\n${dumped}\n---\n${body.startsWith("\n") || body === "" ? body : `\n${body}`}`;
  };

  let win = winning;
  let rej = rejected;
  let next = build(win, rej);
  while (new TextEncoder().encode(next).length > MAX_BRAIN_FILE_BYTES && (win.length > 0 || rej.length > 0)) {
    if (win.length >= rej.length && win.length) win = win.slice(0, -1);
    else rej = rej.slice(0, -1);
    next = build(win, rej);
  }

  const parsed = parseBrainFile("voice.md", next);
  if (!parsed.ok) throw new VoiceError(parsed.errors.join("; "));
  loadBrain({ dir });
  const saved = saveBrainFile("voice.md", parsed.file.content, { repo, actor, dir, workspaceId });
  if (!saved.ok) throw new VoiceError(saved.errors.join("; "));
  repo.recordDecision(
    { entityType: "brain", action: "voice.sync", outcome: saved.changed ? "updated" : "duplicate", reason: "synced voice examples to voice.md", details: { winning: win.length, rejected: rej.length } },
    { actor },
  );
  return { winning: win.length, rejected: rej.length, changed: saved.changed };
}

export function draftText(draft: Draft, approval?: { editedSubject: string | null; editedBody: string | null } | null): { subject: string; body: string } {
  return {
    subject: approval?.editedSubject ?? draft.subject ?? "",
    body: approval?.editedBody ?? draft.body ?? "",
  };
}

export function saveExampleFromDraft(
  draftId: number,
  kind: VoiceExampleKind,
  reason: string | undefined,
  options: VoiceOptions & { subject?: string; body?: string } = {},
): VoiceExample {
  const repo = repoOf(options);
  const draft = repo.getDraft(draftId);
  if (!draft) throw new VoiceError("draft not found");
  const approval = repo.getApproval(draftId);
  const text = draftText(draft, approval);
  return saveVoiceExample(
    workspaceOf(options),
    {
      kind,
      stylePreset: draft.stylePreset,
      subject: options.subject ?? text.subject,
      body: options.body ?? text.body,
      reason: reason ?? approval?.reason ?? undefined,
      sourceDraftId: draft.id,
    },
    options,
  );
}

export function saveExampleFromSend(sendId: number, kind: VoiceExampleKind, reason: string | undefined, options: VoiceOptions = {}): VoiceExample {
  const repo = repoOf(options);
  const send = repo.getSend(sendId);
  if (!send) throw new VoiceError("send not found");
  const draft = repo.getDraft(send.draftId);
  if (!draft) throw new VoiceError("draft not found");
  const replies = repo.listReplies(send.id);
  const latest = replies[0];
  if (kind === "winning" && latest && latest.outcome !== "positive_meeting" && latest.outcome !== "interested") {
    throw new VoiceError("winning examples from Sent need a positive_meeting or interested reply");
  }
  if (kind === "rejected" && latest && latest.outcome !== "not_interested") {
    throw new VoiceError("rejected examples from Sent need a not_interested reply");
  }
  return saveVoiceExample(
    workspaceOf(options),
    {
      kind,
      stylePreset: draft.stylePreset,
      subject: send.subject,
      body: send.finalBody,
      reason: reason ?? latest?.notes ?? (kind === "winning" ? `reply ${latest?.outcome ?? "positive"}` : "not interested"),
      sourceDraftId: draft.id,
      sourceReplyOutcome: latest?.outcome ?? null,
    },
    options,
  );
}

export function recentExamples(workspaceId: string, options: VoiceOptions = {}): { winning: VoiceExample[]; rejected: VoiceExample[] } {
  const all = listVoiceExamples(workspaceId, options);
  return {
    winning: all.filter((e) => e.kind === "winning").slice(0, 3),
    rejected: all.filter((e) => e.kind === "rejected").slice(0, 2),
  };
}
