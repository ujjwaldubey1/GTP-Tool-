import { loadBrain } from "../brain/loader";
import { getStore, type Draft, type Repository } from "../db";
import { isNamedApprover } from "../db/outbound";
import { LIMITS } from "../domain/constants";
import type { ValidationResult } from "../drafting/types";
import { describeFailures, validateDraft } from "../drafting/validator";
import type { ApprovalInput, ApprovalResult, OutboundOptions, RejectionInput } from "./types";

export type ApprovalOptions = OutboundOptions & { brainDir?: string };

const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "");

export function validateEdit(draft: Draft, subject: string, body: string, brainDir?: string): ValidationResult {
  if (!draft.researchBrief || !draft.citedSignalUrl || !draft.citedProofUrl) throw new Error("draft has no research brief");
  return validateDraft({ subject, body, citedSignalUrl: draft.citedSignalUrl, citedProofUrl: draft.citedProofUrl }, draft.researchBrief, loadBrain({ dir: brainDir }));
}

function refuse(repo: Repository, actor: string, draftId: number, action: string, code: string, detail: string, failures: ValidationResult["failures"] = []): ApprovalResult {
  repo.recordDecision(
    { entityType: "approval", action, outcome: "rejected", reason: `${code}: ${detail}`.slice(0, 500), details: { code, draftId, failures: failures.map((f) => f.id) } },
    { actor },
  );
  return { ok: false, code, detail, failures };
}

function prepare(draftId: number, approverName: unknown, action: string, options: ApprovalOptions) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (isNamedApprover(approverName) ? approverName.trim() : "operator");
  if (!Number.isInteger(draftId) || draftId < 1) return { error: refuse(repo, actor, 0, action, "not_found", "draft not found") };
  const draft = repo.getDraft(draftId);
  if (!draft) return { error: refuse(repo, actor, draftId, action, "not_found", "draft not found") };
  if (draft.status !== "pending_review") return { error: refuse(repo, actor, draftId, action, "not_pending_review", `draft is ${draft.status}`) };
  if (!isNamedApprover(approverName)) return { error: refuse(repo, actor, draftId, action, "approver_required", "enter the approver's name") };
  return { repo, actor, draft, approverName: approverName.trim() };
}

/** Approves a pending draft after re-running the Step 5 validator on the final text. */
export function approveDraft(draftId: number, input: ApprovalInput, options: ApprovalOptions = {}): ApprovalResult {
  const ready = prepare(draftId, input?.approverName, "approval.approve", options);
  if ("error" in ready) return ready.error!;
  const { repo, actor, draft, approverName } = ready;

  const subject = input.editedSubject === undefined ? draft.subject! : clean(input.editedSubject);
  const body = input.editedBody === undefined ? draft.body! : clean(input.editedBody);
  const validation = validateEdit(draft, subject, body, options.brainDir);
  if (!validation.ok) return refuse(repo, actor, draftId, "approval.approve", "validation_failed", describeFailures(validation), validation.failures);

  const result = repo.recordApproval(
    {
      draftId,
      decision: "approved",
      approverName,
      reason: clean(input.reason).slice(0, LIMITS.reasonMax) || null,
      editedSubject: subject !== draft.subject ? subject : null,
      editedBody: body !== draft.body ? body : null,
      details: { wordCount: validation.wordCount, sentenceCount: validation.sentenceCount },
    },
    { actor },
  );
  return result.ok ? { ...result, validation } : { ...result, failures: [] };
}

export function rejectDraft(draftId: number, input: RejectionInput, options: ApprovalOptions = {}): ApprovalResult {
  const ready = prepare(draftId, input?.approverName, "approval.reject", options);
  if ("error" in ready) return ready.error!;
  const { repo, actor, approverName } = ready;
  const reason = clean(input.reason).slice(0, LIMITS.reasonMax);
  if (!reason) return refuse(repo, actor, draftId, "approval.reject", "reason_required", "enter a rejection reason");
  const result = repo.recordApproval({ draftId, decision: "rejected", approverName, reason, editedSubject: null, editedBody: null }, { actor });
  return result.ok ? { ...result, validation: null } : { ...result, failures: [] };
}
