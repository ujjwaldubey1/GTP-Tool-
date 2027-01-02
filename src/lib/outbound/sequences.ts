import { loadBrain } from "../brain/loader";
import { getStore, type Draft, type Repository, type Sequence, type SequenceStep } from "../db";
import { isNamedApprover } from "../db/outbound";
import type { SequenceCancelReason } from "../domain/constants";
import { SEQUENCE_LIMITS } from "../domain/constants";
import { validateEdit } from "./approval";
import { generateFollowUpDrafts, validateFollowUp, type FollowUpDraft } from "./follow-up";
import { addUtcDays, nextSendWindowStart, toUtcIso } from "./window";
import type { OutboundOptions } from "./types";

export type SequenceOptions = OutboundOptions & { brainDir?: string; now?: Date };

export type EnrollInput = {
  approverName: string;
  editedSubject?: string;
  editedBody?: string;
  followUps?: FollowUpDraft[];
};

export type EnrollResult =
  | { ok: true; sequence: Sequence; steps: SequenceStep[]; draft: Draft }
  | { ok: false; code: string; detail: string };

const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "");

function refuse(repo: Repository, actor: string, draftId: number, code: string, detail: string): EnrollResult {
  repo.recordDecision(
    { entityType: "approval", action: "sequence.enroll", outcome: "rejected", reason: `${code}: ${detail}`.slice(0, 500), details: { code, draftId } },
    { actor },
  );
  return { ok: false, code, detail };
}

/** Generates Touch 2 and Touch 3 previews for the Approval Queue. Writes nothing. */
export function previewFollowUps(draftId: number, options: SequenceOptions = {}): { ok: true; followUps: FollowUpDraft[] } | { ok: false; detail: string } {
  const repo = options.repo ?? getStore().repo;
  const draft = repo.getDraft(draftId);
  if (!draft?.researchBrief || !draft.subject) return { ok: false, detail: "draft not found" };
  try {
    const brain = loadBrain({ dir: options.brainDir });
    return { ok: true, followUps: generateFollowUpDrafts({ subject: draft.subject }, draft.researchBrief, brain, repo) };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "could not generate follow-ups" };
  }
}

/**
 * Validates every touch, then writes approval + sequence + steps in one transaction.
 * Unapproved or invalid follow-up text never reaches the queue.
 */
export function approveAndScheduleSequence(draftId: number, input: EnrollInput, options: SequenceOptions = {}): EnrollResult {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (isNamedApprover(input?.approverName) ? input.approverName.trim() : "operator");
  const now = options.now ?? new Date();
  if (!Number.isInteger(draftId) || draftId < 1) return refuse(repo, actor, 0, "not_found", "draft not found");
  const draft = repo.getDraft(draftId);
  if (!draft) return refuse(repo, actor, draftId, "not_found", "draft not found");
  if (!isNamedApprover(input?.approverName)) return refuse(repo, actor, draftId, "approver_required", "enter the approver's name");
  if (draft.status !== "pending_review" && draft.status !== "approved") {
    return refuse(repo, actor, draftId, "not_pending_review", `draft is ${draft.status}`);
  }

  const subject = input.editedSubject === undefined ? draft.subject! : clean(input.editedSubject);
  const body = input.editedBody === undefined ? draft.body! : clean(input.editedBody);
  if (draft.status === "pending_review") {
    const validation = validateEdit(draft, subject, body, options.brainDir);
    if (!validation.ok) return refuse(repo, actor, draftId, "validation_failed", "Touch 1 failed validation");
  }

  const brain = loadBrain({ dir: options.brainDir });
  const followUps = input.followUps ?? (draft.researchBrief ? generateFollowUpDrafts({ subject }, draft.researchBrief, brain, repo) : []);
  if (followUps.length > 2) return refuse(repo, actor, draftId, "too_many_touches", "a sequence can have at most 3 touches");
  for (const [index, followUp] of followUps.entries()) {
    const stepNumber = (index + 2) as 2 | 3;
    const check = validateFollowUp(followUp, stepNumber, brain, repo);
    if (!check.ok) return refuse(repo, actor, draftId, "validation_failed", `Touch ${stepNumber}: ${check.detail}`);
  }

  const settings = repo.getWorkspaceSendSettings();
  const touch1At = nextSendWindowStart(now, settings);
  const touches = [
    { stepNumber: 1 as const, delayDays: 0, subject, body, scheduledFor: toUtcIso(touch1At) },
    ...followUps.map((followUp, index) => {
      const delayDays = followUp.delayDays || (index === 0 ? SEQUENCE_LIMITS.touch2DelayDays : SEQUENCE_LIMITS.touch3DelayDays);
      return {
        stepNumber: (index + 2) as 2 | 3,
        delayDays,
        subject: followUp.subject.trim(),
        body: followUp.body.trim(),
        scheduledFor: toUtcIso(nextSendWindowStart(addUtcDays(touch1At, delayDays), settings)),
      };
    }),
  ];

  const result = repo.enrollSequence(
    {
      draftId,
      approverName: input.approverName.trim(),
      editedSubject: subject !== draft.subject ? subject : null,
      editedBody: body !== draft.body ? body : null,
      touches,
      now: toUtcIso(now),
      approvePending: draft.status === "pending_review",
    },
    { actor },
  );
  return result.ok ? { ok: true, sequence: result.sequence, steps: result.steps, draft: result.draft } : result;
}

export function updateSendSettings(
  input: {
    autoSendEnabled: boolean;
    timezone: string;
    sendWindowStartHour: number;
    sendWindowEndHour: number;
    weekdaysOnly: boolean;
    minGapSeconds: number;
    maxSendsPerDay: number;
  },
  options: SequenceOptions = {},
) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? "operator";
  if (input.sendWindowStartHour < 0 || input.sendWindowStartHour > 23) throw new Error("send window start must be 0-23");
  if (input.sendWindowEndHour < 1 || input.sendWindowEndHour > 24) throw new Error("send window end must be 1-24");
  if (input.sendWindowStartHour >= input.sendWindowEndHour) throw new Error("send window start must be before end");
  if (input.maxSendsPerDay < 1 || input.maxSendsPerDay > 100) throw new Error("max sends per day must be 1-100");
  if (input.minGapSeconds < 0) throw new Error("min gap cannot be negative");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: input.timezone }).format(new Date());
  } catch {
    throw new Error("timezone must be a valid IANA name");
  }
  return repo.upsertWorkspaceSendSettings(repo.getWorkspaceSendSettings().workspaceId, input, { actor });
}

export function pauseSequence(sequenceId: number, options: SequenceOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  return repo.pauseSequence(sequenceId, { actor: options.actor ?? "operator" });
}

export function resumeSequence(sequenceId: number, options: SequenceOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  return repo.resumeSequence(sequenceId, { actor: options.actor ?? "operator" });
}

export function cancelSequence(sequenceId: number, options: SequenceOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  return repo.cancelSequence(sequenceId, { actor: options.actor ?? "operator" });
}

export function cancelActiveSequencesForContact(
  workspaceId: string,
  input: { personId?: number; domain?: string; email?: string; reason: SequenceCancelReason },
  options: SequenceOptions = {},
) {
  void workspaceId;
  const repo = options.repo ?? getStore().repo;
  return repo.cancelSequencesForContact(input, { actor: options.actor ?? "operator" });
}
