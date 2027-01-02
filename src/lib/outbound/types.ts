import type { Approval, Draft, Reply, Repository, Send } from "../db";
import type { SendBlock } from "../db/outbound";
import type { ReplyOutcome, SendMode } from "../domain/constants";
import type { ValidationResult, ValidatorCheck } from "../drafting/types";

export type OutboundOptions = { repo?: Repository; actor?: string };

export type ApprovalInput = { approverName: string; editedSubject?: string; editedBody?: string; reason?: string };
export type RejectionInput = { approverName: string; reason: string };

export type ApprovalResult =
  | { ok: true; approval: Approval; draft: Draft; validation: ValidationResult | null }
  | { ok: false; code: string; detail: string; failures: ValidatorCheck[] };

export type OutboundEmail = { to: string; subject: string; text: string; idempotencyKey: string; from?: string };

export interface SendProvider {
  readonly name: string;
  readonly mode: SendMode;
  send(email: OutboundEmail): Promise<{ messageId: string }>;
}

export type SendResult =
  | { ok: true; send: Send }
  | { ok: false; code: SendBlock | "provider_unavailable" | "send_failed"; detail: string; send?: Send };

export type ReplyInput = { outcome: ReplyOutcome; notes?: string | null; receivedAt?: string | null };

export type ReplyResult =
  | { ok: true; reply: Reply; suppressed: string | null; invalidated: string | null }
  | { ok: false; code: string; detail: string };

export const CRM_COLUMNS = [
  "domain",
  "company_name",
  "contact_name",
  "contact_email",
  "title",
  "signal_type",
  "signal_url",
  "signal_date",
  "draft_status",
  "approver_name",
  "approved_at",
  "send_status",
  "sent_at",
  "reply_outcome",
  "reply_notes",
] as const;

export type CrmRecord = Record<(typeof CRM_COLUMNS)[number], string>;

export interface CrmExportProvider {
  readonly name: string;
  export(records: CrmRecord[]): Promise<{ location: string; count: number }>;
}
