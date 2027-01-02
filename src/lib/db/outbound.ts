import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { cancelActiveSequences } from "./sequence-cancel";
import { applyBounceBreaker, recordInboxSend } from "./deliverability";
import { NON_HUMAN_APPROVERS, UNSUBSCRIBE_LINE, type ApprovalDecision, type EntityType, type Outcome, type ReplyOutcome, type SendMode } from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import { idSchema } from "../domain/validation";
import { getActiveWorkspaceId } from "../workspace/context";
import type { Db, Tx } from "./client";
import type { Context } from "./repository";
import {
  accounts,
  approvals,
  drafts,
  people,
  replies,
  sends,
  sequences,
  suppression,
  type Account,
  type Approval,
  type Draft,
  type Person,
  type Reply,
  type Send,
  type Suppression,
} from "./schema";

type Reader = Db | Tx;
type Log = (event: { outcome: Outcome; entityId?: number | null; details?: Record<string, unknown> }) => void;

export type OutboundDeps = {
  db: Db;
  mutate: <T>(ctx: Context, entityType: EntityType, action: string, body: (tx: Tx, log: Log) => T) => T;
  writeEvent: (tx: Tx, ctx: Context, event: { entityType: EntityType; entityId?: number | null; action: string; outcome: Outcome; details?: Record<string, unknown> }) => unknown;
  findPersonSuppression: (target: Reader, account: Account, email: string | null) => Suppression | null;
};

export const SEND_IN_PROGRESS = "send in progress";

export function isNamedApprover(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const value = name.trim();
  return value.length >= 2 && value.length <= 100 && /\p{L}/u.test(value) && !(NON_HUMAN_APPROVERS as readonly string[]).includes(value.toLowerCase());
}

export function withUnsubscribe(body: string): string {
  return `${body}\n\n${UNSUBSCRIBE_LINE}`;
}

export type SendBlock =
  | "approval_required"
  | "already_sent"
  | "suppressed"
  | "contact_not_eligible"
  | "not_shortlisted"
  | "cap_reached"
  | "inbox_unavailable"
  | "dns_critical"
  | "bounce_breaker"
  | "plan_live_send_disabled"
  | "plan_quota_exceeded";

export type SendCheck =
  | { ok: true; draft: Draft; approval: Approval; account: Account; person: Person; recipient: string; subject: string; finalBody: string }
  | { ok: false; code: SendBlock; detail: string };

export function createOutboundRepository({ db, mutate, writeEvent, findPersonSuppression }: OutboundDeps) {
  const ws = () => getActiveWorkspaceId();
  const draftById = (t: Reader, id: number) => t.select().from(drafts).where(and(eq(drafts.id, id), eq(drafts.workspaceId, ws()))).get() ?? null;
  const approvalFor = (t: Reader, draftId: number) => t.select().from(approvals).where(and(eq(approvals.draftId, draftId), eq(approvals.workspaceId, ws()))).get() ?? null;
  const sendFor = (t: Reader, draftId: number) =>
    t.select().from(sends).where(and(eq(sends.draftId, draftId), eq(sends.workspaceId, ws()))).orderBy(sends.id).get() ?? null;
  const sequenceForDraft = (t: Reader, draftId: number) =>
    t.select().from(sequences).where(and(eq(sequences.draftId, draftId), eq(sequences.workspaceId, ws()))).get() ?? null;
  const accountById = (t: Reader, id: number) => t.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.workspaceId, ws()))).get() ?? null;
  const personById = (t: Reader, id: number | null) => (id === null ? null : (t.select().from(people).where(and(eq(people.id, id), eq(people.workspaceId, ws()))).get() ?? null));
  const sendsOn = (t: Reader, day: string) => t.select({ n: count() }).from(sends).where(and(eq(sends.workspaceId, ws()), sql`substr(${sends.sentAt}, 1, 10) = ${day}`)).get()?.n ?? 0;

  function eligibility(t: Reader, draft: Draft): { ok: true; account: Account; person: Person; email: string } | { ok: false; code: SendBlock; detail: string } {
    const account = accountById(t, draft.accountId);
    const person = personById(t, draft.personId);
    if (!account || !person) return { ok: false, code: "contact_not_eligible", detail: "contact not found" };
    const blocked = findPersonSuppression(t, account, person.email);
    if (blocked) return { ok: false, code: "suppressed", detail: `suppressed ${blocked.type} ${blocked.value}: ${blocked.reason}` };
    if (!person.email || person.emailVerificationStatus !== "valid") {
      return { ok: false, code: "contact_not_eligible", detail: `email verification is ${person.email ? person.emailVerificationStatus : "missing"}` };
    }
    if (account.qualificationStatus !== "shortlisted" || (account.status !== "new" && account.status !== "qualified")) {
      return { ok: false, code: "not_shortlisted", detail: `account is ${account.qualificationStatus ?? account.status}` };
    }
    return { ok: true, account, person, email: person.email };
  }

  function check(t: Reader, draftId: number, maxPerDay: number, at: string): SendCheck {
    if (sendFor(t, draftId)) return { ok: false, code: "already_sent", detail: "this draft already has a send" };
    if (sequenceForDraft(t, draftId)) return { ok: false, code: "already_sent", detail: "this draft is enrolled in a sequence" };
    const draft = draftById(t, draftId);
    const approval = approvalFor(t, draftId);
    if (!draft || draft.status !== "approved" || approval?.decision !== "approved" || !isNamedApprover(approval.approverName)) {
      return { ok: false, code: "approval_required", detail: draft ? `draft is ${draft.status} and needs a named approval` : "draft not found" };
    }
    const eligible = eligibility(t, draft);
    if (!eligible.ok) return eligible;
    const used = sendsOn(t, at.slice(0, 10));
    if (used >= maxPerDay) return { ok: false, code: "cap_reached", detail: `MAX_SENDS_PER_DAY ${maxPerDay} reached (${used} today)` };
    return {
      ok: true,
      draft,
      approval,
      account: eligible.account,
      person: eligible.person,
      recipient: eligible.email,
      subject: approval.editedSubject ?? draft.subject!,
      finalBody: withUnsubscribe(approval.editedBody ?? draft.body!),
    };
  }

  function recordApproval(
    input: { draftId: number; decision: ApprovalDecision; approverName: string; reason: string | null; editedSubject: string | null; editedBody: string | null; details?: Record<string, unknown> },
    ctx: Context,
  ): { ok: true; approval: Approval; draft: Draft } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "approval", input.decision === "approved" ? "approval.approve" : "approval.reject", (tx, log) => {
      const refuse = (code: string, detail: string) => {
        log({ outcome: code === "suppressed" ? "suppressed" : "rejected", details: { reason: `${code}: ${detail}`, code, draftId: input.draftId } });
        return { ok: false as const, code, detail };
      };
      const draft = draftById(tx, idSchema.parse(input.draftId));
      if (!draft) return refuse("not_found", "draft not found");
      if (draft.status !== "pending_review") return refuse("not_pending_review", `draft is ${draft.status}`);
      if (!isNamedApprover(input.approverName)) return refuse("approver_required", "enter the approver's name");
      if (input.decision === "approved") {
        const eligible = eligibility(tx, draft);
        if (!eligible.ok) return refuse(eligible.code, eligible.detail);
      }
      const approval = tx
        .insert(approvals)
        .values({
          workspaceId: ws(),
          draftId: draft.id,
          decision: input.decision,
          approverName: input.approverName.trim(),
          reason: input.reason,
          editedSubject: input.editedSubject,
          editedBody: input.editedBody,
          decidedAt: nowUtc(),
        })
        .returning()
        .get();
      const updated = tx.update(drafts).set({ status: input.decision }).where(eq(drafts.id, draft.id)).returning().get();
      log({
        outcome: "created",
        entityId: approval.id,
        details: {
          ...input.details,
          reason: `${input.decision} by ${approval.approverName}${approval.reason ? `: ${approval.reason}` : ""}`,
          draftId: draft.id,
          approverName: approval.approverName,
          edited: !!(approval.editedSubject || approval.editedBody),
        },
      });
      return { ok: true as const, approval, draft: updated };
    });
  }

  /** Rechecks every send guard and claims the draft's single send row in one transaction. */
  function claimSend(
    input: { draftId: number; providerName: string; mode: SendMode; maxPerDay: number; senderInboxId?: number | null },
    ctx: Context & { runId: number },
  ): { ok: true; send: Send } | { ok: false; code: SendBlock; detail: string } {
    return mutate(ctx, "send", "send.claim", (tx, log) => {
      const at = nowUtc();
      const result = check(tx, idSchema.parse(input.draftId), input.maxPerDay, at);
      if (!result.ok) {
        log({ outcome: blockOutcome(result.code), details: { reason: `${result.code}: ${result.detail}`, code: result.code, draftId: input.draftId } });
        return result;
      }
      const live = input.mode === "live";
      const send = tx
        .insert(sends)
        .values({
          workspaceId: ws(),
          draftId: result.draft.id,
          runId: ctx.runId,
          providerName: input.providerName,
          mode: input.mode,
          recipientEmail: result.recipient,
          subject: result.subject,
          finalBody: result.finalBody,
          providerMessageId: live ? null : `dry-run-${result.draft.id}`,
          status: live ? "failed" : "dry_run_logged",
          errorMessage: live ? SEND_IN_PROGRESS : null,
          sentAt: at,
          sequenceStepId: null,
          senderInboxId: input.senderInboxId ?? null,
        })
        .returning()
        .get();
      if (!live) markSent(tx, ctx, send);
      log({
        outcome: live ? "started" : "created",
        entityId: send.id,
        details: { reason: `${input.mode} send to ${send.recipientEmail}`, draftId: send.draftId, mode: send.mode, provider: send.providerName, approverName: result.approval.approverName },
      });
      return { ok: true as const, send };
    });
  }

  function markSent(tx: Tx, ctx: Context, send: Send) {
    tx.update(drafts).set({ status: "sent" }).where(eq(drafts.id, send.draftId)).run();
    if (send.senderInboxId) recordInboxSend(tx, send.senderInboxId, send.sentAt);
    writeEvent(tx, ctx, { entityType: "send", entityId: send.id, action: "email.sent", outcome: "completed", details: { reason: `${send.mode} send recorded`, draftId: send.draftId, mode: send.mode } });
  }

  function finalizeSend(sendId: number, result: { messageId: string } | { error: string }, ctx: Context): Send {
    return mutate(ctx, "send", "send.finalize", (tx, log) => {
      const ok = "messageId" in result;
      const send = tx
        .update(sends)
        .set(ok ? { status: "sent", providerMessageId: result.messageId, errorMessage: null, sentAt: nowUtc() } : { status: "failed", errorMessage: result.error.slice(0, 500) || "send failed" })
        .where(and(eq(sends.id, sendId), eq(sends.errorMessage, SEND_IN_PROGRESS)))
        .returning()
        .get();
      if (!send) throw new Error(`send ${sendId} is not in progress`);
      if (ok) markSent(tx, ctx, send);
      log({ outcome: ok ? "completed" : "failed", entityId: send.id, details: { reason: ok ? "live send accepted" : send.errorMessage, draftId: send.draftId } });
      return send;
    });
  }

  function recordReply(
    input: { sendId: number; outcome: ReplyOutcome; notes: string | null; receivedAt: string },
    ctx: Context,
  ): { ok: true; reply: Reply; suppressed: string | null; invalidated: string | null } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "reply", "reply.log", (tx, log) => {
      const refuse = (code: string, detail: string, outcome: Outcome = "rejected") => {
        log({ outcome, details: { reason: `${code}: ${detail}`, code, sendId: input.sendId } });
        return { ok: false as const, code, detail };
      };
      const send = tx.select().from(sends).where(and(eq(sends.id, idSchema.parse(input.sendId)), eq(sends.workspaceId, ws()))).get();
      if (!send) return refuse("not_found", "send not found");
      if (send.status === "failed") return refuse("not_sent", "this send failed");
      const draft = draftById(tx, send.draftId)!;
      const person = personById(tx, draft.personId)!;
      if (input.outcome === "opt_out" || input.outcome === "hard_bounce") {
        const existing = tx.select().from(replies).where(and(eq(replies.sendId, send.id), eq(replies.outcome, input.outcome))).get();
        if (existing) return refuse("duplicate_reply", `${input.outcome} is already logged for this send`, "duplicate");
      }
      const now = nowUtc();
      const reply = tx
        .insert(replies)
        .values({ workspaceId: ws(), sendId: send.id, accountId: draft.accountId, personId: person.id, outcome: input.outcome, notes: input.notes, receivedAt: input.receivedAt, loggedAt: now })
        .returning()
        .get();

      let suppressed: string | null = null;
      let invalidated: string | null = null;
      if (input.outcome === "opt_out") {
        const email = send.recipientEmail;
        const found = tx.select().from(suppression).where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, "email"), eq(suppression.value, email))).get();
        if (!found) {
          const entry = tx.insert(suppression).values({ workspaceId: ws(), type: "email", value: email, reason: "opt_out", addedBy: "reply_loop", createdAt: now }).returning().get();
          writeEvent(tx, ctx, { entityType: "suppression", entityId: entry.id, action: "suppression.add", outcome: "created", details: { reason: `suppressed email ${email}`, type: "email", value: email, suppressionReason: "opt_out", addedBy: "reply_loop" } });
        }
        suppressed = email;
      }
      if (input.outcome === "hard_bounce") {
        if (person.email === send.recipientEmail && person.emailVerificationStatus !== "invalid") {
          tx.update(people).set({ emailVerificationStatus: "invalid", verifiedAt: now }).where(eq(people.id, person.id)).run();
          writeEvent(tx, ctx, { entityType: "person", entityId: person.id, action: "person.email", outcome: "held", details: { reason: "DROP_EMAIL: hard bounce", emailVerificationStatus: "invalid" } });
        }
        writeEvent(tx, ctx, { entityType: "send", entityId: send.id, action: "email.hard_bounce", outcome: "held", details: { reason: `hard bounce for ${send.recipientEmail}`, replyId: reply.id } });
        invalidated = send.recipientEmail;
      }
      const cancelReason = input.outcome === "hard_bounce" ? "bounce" : "reply";
      cancelActiveSequences(tx, ctx, writeEvent, { personId: person.id, reason: cancelReason });
      if (input.outcome === "hard_bounce") applyBounceBreaker(tx, ctx, writeEvent, { sendId: send.id, inboxId: send.senderInboxId });
      log({ outcome: "created", entityId: reply.id, details: { reason: `reply ${input.outcome}`, sendId: send.id, draftId: draft.id, replyOutcome: input.outcome } });
      return { ok: true as const, reply, suppressed, invalidated };
    });
  }

  return {
    getDraft: (id: number) => draftById(db, idSchema.parse(id)),
    getApproval: (draftId: number) => approvalFor(db, idSchema.parse(draftId)),
    getSend: (id: number) => db.select().from(sends).where(and(eq(sends.id, idSchema.parse(id)), eq(sends.workspaceId, ws()))).get() ?? null,
    getSendForDraft: (draftId: number) => sendFor(db, idSchema.parse(draftId)),
    listApprovals: () => db.select().from(approvals).where(eq(approvals.workspaceId, ws())).orderBy(desc(approvals.id)).all(),
    listSends: () => db.select().from(sends).where(eq(sends.workspaceId, ws())).orderBy(desc(sends.id)).all(),
    listReplies: (sendId?: number) => {
      const q = db.select().from(replies);
      return (sendId === undefined ? q.where(eq(replies.workspaceId, ws())) : q.where(and(eq(replies.workspaceId, ws()), eq(replies.sendId, idSchema.parse(sendId))))).orderBy(desc(replies.receivedAt), desc(replies.id)).all();
    },
    listOutboundDrafts: () => db.select().from(drafts).where(and(eq(drafts.workspaceId, ws()), inArray(drafts.status, ["approved", "sent"]))).orderBy(drafts.id).all(),
    countSendsToday: () => sendsOn(db, nowUtc().slice(0, 10)),
    checkSend: (draftId: number, maxPerDay: number) => check(db, idSchema.parse(draftId), maxPerDay, nowUtc()),
    recordApproval,
    claimSend,
    finalizeSend,
    recordReply,
  };
}

export function blockOutcome(code: SendBlock): Outcome {
  if (code === "suppressed") return "suppressed";
  if (code === "already_sent") return "duplicate";
  if (code === "approval_required") return "rejected";
  return "held";
}
