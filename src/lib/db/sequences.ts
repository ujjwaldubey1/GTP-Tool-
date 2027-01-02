import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import {
  SEND_WINDOW_DEFAULTS,
  type EntityType,
  type Outcome,
  type SequenceCancelReason,
  type SendMode,
} from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import { idSchema } from "../domain/validation";
import { getActiveWorkspaceId } from "../workspace/context";
import type { Db, Tx } from "./client";
import { isNamedApprover, SEND_IN_PROGRESS, withUnsubscribe } from "./outbound";
import { recordInboxSend } from "./deliverability";
import { cancelActiveSequences } from "./sequence-cancel";
import type { Context } from "./repository";
import {
  accounts,
  approvals,
  drafts,
  people,
  replies,
  sends,
  sequenceSteps,
  sequences,
  workspaceSendSettings,
  type Account,
  type Approval,
  type Draft,
  type Send,
  type Sequence,
  type SequenceStep,
  type Suppression,
  type WorkspaceSendSettingsRow,
} from "./schema";

type Reader = Db | Tx;
type Log = (event: { outcome: Outcome; entityId?: number | null; details?: Record<string, unknown> }) => void;

export type SequencesDeps = {
  db: Db;
  mutate: <T>(ctx: Context, entityType: EntityType, action: string, body: (tx: Tx, log: Log) => T) => T;
  writeEvent: (tx: Tx, ctx: Context, event: { entityType: EntityType; entityId?: number | null; action: string; outcome: Outcome; details?: Record<string, unknown> }) => unknown;
  findPersonSuppression: (target: Reader, account: Account, email: string | null) => Suppression | null;
};

export type SendSettings = {
  workspaceId: string;
  autoSendEnabled: boolean;
  timezone: string;
  sendWindowStartHour: number;
  sendWindowEndHour: number;
  weekdaysOnly: boolean;
  minGapSeconds: number;
  maxSendsPerDay: number;
  bounceBreakerPaused: boolean;
  updatedAt: string | null;
};

export type SendSettingsInput = Omit<SendSettings, "workspaceId" | "updatedAt" | "bounceBreakerPaused">;

export type SequenceTouchInput = {
  stepNumber: 1 | 2 | 3;
  delayDays: number;
  subject: string;
  body: string;
  scheduledFor: string;
};

export { cancelActiveSequences, cancelStatus } from "./sequence-cancel";

export function defaultSendSettings(workspaceId: string): SendSettings {
  return { workspaceId, ...SEND_WINDOW_DEFAULTS, updatedAt: null };
}

export function fromSendSettingsRow(row: WorkspaceSendSettingsRow): SendSettings {
  return {
    workspaceId: row.workspaceId,
    autoSendEnabled: row.autoSendEnabled,
    timezone: row.timezone,
    sendWindowStartHour: row.sendWindowStartHour,
    sendWindowEndHour: row.sendWindowEndHour,
    weekdaysOnly: row.weekdaysOnly,
    minGapSeconds: row.minGapSeconds,
    maxSendsPerDay: Math.min(row.maxSendsPerDay, 100),
    bounceBreakerPaused: row.bounceBreakerPaused,
    updatedAt: row.updatedAt,
  };
}

export function createSequencesRepository({ db, mutate, writeEvent, findPersonSuppression }: SequencesDeps) {
  const ws = () => getActiveWorkspaceId();

  const settingsRow = (target: Reader, workspaceId = ws()) =>
    target.select().from(workspaceSendSettings).where(eq(workspaceSendSettings.workspaceId, workspaceId)).get() ?? null;

  function getWorkspaceSendSettings(workspaceId = ws()): SendSettings {
    const row = settingsRow(db, workspaceId);
    return row ? fromSendSettingsRow(row) : defaultSendSettings(workspaceId);
  }

  function upsertWorkspaceSendSettings(workspaceId: string, input: SendSettingsInput, ctx: Context): SendSettings {
    return mutate(ctx, "send", "send.settings", (tx, log) => {
      const existing = settingsRow(tx, workspaceId);
      const values = {
        workspaceId,
        autoSendEnabled: input.autoSendEnabled,
        timezone: input.timezone,
        sendWindowStartHour: input.sendWindowStartHour,
        sendWindowEndHour: input.sendWindowEndHour,
        weekdaysOnly: input.weekdaysOnly,
        minGapSeconds: input.minGapSeconds,
        maxSendsPerDay: Math.min(input.maxSendsPerDay, 100),
        bounceBreakerPaused: existing?.bounceBreakerPaused ?? false,
        updatedAt: nowUtc(),
      };
      const row = existing
        ? tx.update(workspaceSendSettings).set(values).where(eq(workspaceSendSettings.workspaceId, workspaceId)).returning().get()
        : tx.insert(workspaceSendSettings).values(values).returning().get();
      log({ outcome: existing ? "updated" : "created", details: { reason: "workspace send settings saved", autoSendEnabled: row.autoSendEnabled, timezone: row.timezone } });
      return fromSendSettingsRow(row);
    });
  }

  function sequenceById(target: Reader, id: number) {
    return target.select().from(sequences).where(and(eq(sequences.id, id), eq(sequences.workspaceId, ws()))).get() ?? null;
  }

  function sequenceForDraft(target: Reader, draftId: number) {
    return target.select().from(sequences).where(and(eq(sequences.draftId, draftId), eq(sequences.workspaceId, ws()))).get() ?? null;
  }

  function stepsFor(target: Reader, sequenceId: number) {
    return target.select().from(sequenceSteps).where(and(eq(sequenceSteps.sequenceId, sequenceId), eq(sequenceSteps.workspaceId, ws()))).orderBy(asc(sequenceSteps.stepNumber)).all();
  }

  function lastWorkspaceSend(target: Reader): Send | null {
    return target.select().from(sends).where(eq(sends.workspaceId, ws())).orderBy(desc(sends.sentAt), desc(sends.id)).get() ?? null;
  }

  function sendsOn(target: Reader, day: string) {
    return target.select({ n: count() }).from(sends).where(and(eq(sends.workspaceId, ws()), sql`substr(${sends.sentAt}, 1, 10) = ${day}`)).get()?.n ?? 0;
  }

  function enrollSequence(
    input: {
      draftId: number;
      approverName: string;
      editedSubject: string | null;
      editedBody: string | null;
      touches: SequenceTouchInput[];
      now: string;
      approvePending: boolean;
    },
    ctx: Context,
  ): { ok: true; sequence: Sequence; steps: SequenceStep[]; approval: Approval; draft: Draft } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "approval", "sequence.enroll", (tx, log) => {
      const refuse = (code: string, detail: string) => {
        log({ outcome: "rejected", details: { reason: `${code}: ${detail}`, code, draftId: input.draftId } });
        return { ok: false as const, code, detail };
      };
      const draft = tx.select().from(drafts).where(and(eq(drafts.id, idSchema.parse(input.draftId)), eq(drafts.workspaceId, ws()))).get();
      if (!draft) return refuse("not_found", "draft not found");
      if (!isNamedApprover(input.approverName)) return refuse("approver_required", "enter the approver's name");
      if (sequenceForDraft(tx, draft.id)) return refuse("already_enrolled", "this draft already has a sequence");
      if (tx.select().from(sends).where(and(eq(sends.draftId, draft.id), eq(sends.workspaceId, ws()))).get()) {
        return refuse("already_sent", "this draft already has a send");
      }

      let approval = tx.select().from(approvals).where(and(eq(approvals.draftId, draft.id), eq(approvals.workspaceId, ws()))).get() ?? null;
      if (input.approvePending) {
        if (draft.status !== "pending_review") return refuse("not_pending_review", `draft is ${draft.status}`);
        approval = tx
          .insert(approvals)
          .values({
            workspaceId: ws(),
            draftId: draft.id,
            decision: "approved",
            approverName: input.approverName.trim(),
            reason: null,
            editedSubject: input.editedSubject,
            editedBody: input.editedBody,
            decidedAt: input.now,
          })
          .returning()
          .get();
        tx.update(drafts).set({ status: "approved" }).where(eq(drafts.id, draft.id)).run();
      } else if (draft.status !== "approved" || approval?.decision !== "approved" || !isNamedApprover(approval.approverName)) {
        return refuse("approval_required", "sequence enrollment needs a named approval");
      }

      const account = tx.select().from(accounts).where(and(eq(accounts.id, draft.accountId), eq(accounts.workspaceId, ws()))).get();
      const person = draft.personId ? tx.select().from(people).where(and(eq(people.id, draft.personId), eq(people.workspaceId, ws()))).get() : null;
      if (!account || !person) return refuse("contact_not_eligible", "contact not found");
      const blocked = findPersonSuppression(tx, account, person.email);
      if (blocked) return refuse("suppressed", `suppressed ${blocked.type} ${blocked.value}: ${blocked.reason}`);
      if (!person.email || person.emailVerificationStatus !== "valid") {
        return refuse("contact_not_eligible", `email verification is ${person.email ? person.emailVerificationStatus : "missing"}`);
      }

      const sequence = tx
        .insert(sequences)
        .values({
          workspaceId: ws(),
          draftId: draft.id,
          accountId: account.id,
          personId: person.id,
          status: "active",
          approverName: (approval?.approverName ?? input.approverName).trim(),
          approvedAt: approval?.decidedAt ?? input.now,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .returning()
        .get();

      const steps = input.touches.map((touch) =>
        tx
          .insert(sequenceSteps)
          .values({
            sequenceId: sequence.id,
            workspaceId: ws(),
            stepNumber: touch.stepNumber,
            delayDays: touch.delayDays,
            subject: touch.subject,
            body: touch.body,
            scheduledFor: touch.scheduledFor,
            status: "scheduled",
            sendId: null,
            sentAt: null,
            createdAt: input.now,
          })
          .returning()
          .get(),
      );

      const updated = tx.select().from(drafts).where(eq(drafts.id, draft.id)).get()!;
      log({
        outcome: "created",
        entityId: sequence.id,
        details: { reason: `sequence enrolled by ${sequence.approverName}`, draftId: draft.id, touches: steps.length, approverName: sequence.approverName },
      });
      return { ok: true as const, sequence, steps, approval: approval!, draft: updated };
    });
  }

  function setSequenceStatus(sequenceId: number, next: "paused" | "active" | "canceled_manual", ctx: Context): { ok: true; sequence: Sequence } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "send", next === "paused" ? "sequence.pause" : next === "active" ? "sequence.resume" : "sequence.cancel", (tx, log) => {
      const sequence = sequenceById(tx, idSchema.parse(sequenceId));
      if (!sequence) {
        log({ outcome: "rejected", details: { reason: "sequence not found", sequenceId } });
        return { ok: false as const, code: "not_found", detail: "sequence not found" };
      }
      if (next === "paused" && sequence.status !== "active") {
        log({ outcome: "rejected", details: { reason: `cannot pause ${sequence.status}`, sequenceId } });
        return { ok: false as const, code: "invalid_status", detail: `cannot pause ${sequence.status}` };
      }
      if (next === "active" && sequence.status !== "paused") {
        log({ outcome: "rejected", details: { reason: `cannot resume ${sequence.status}`, sequenceId } });
        return { ok: false as const, code: "invalid_status", detail: `cannot resume ${sequence.status}` };
      }
      if (next === "canceled_manual" && sequence.status !== "active" && sequence.status !== "paused") {
        log({ outcome: "rejected", details: { reason: `cannot cancel ${sequence.status}`, sequenceId } });
        return { ok: false as const, code: "invalid_status", detail: `cannot cancel ${sequence.status}` };
      }
      const now = nowUtc();
      if (next === "canceled_manual") {
        for (const step of stepsFor(tx, sequence.id).filter((row) => row.status === "scheduled")) {
          tx.update(sequenceSteps).set({ status: "canceled_manual" }).where(eq(sequenceSteps.id, step.id)).run();
        }
      }
      const updated = tx.update(sequences).set({ status: next, updatedAt: now }).where(eq(sequences.id, sequence.id)).returning().get();
      log({ outcome: "updated", entityId: sequence.id, details: { reason: `sequence ${next}`, sequenceId: sequence.id } });
      return { ok: true as const, sequence: updated };
    });
  }

  function listDueSteps(at: string): SequenceStep[] {
    return db
      .select()
      .from(sequenceSteps)
      .where(and(eq(sequenceSteps.workspaceId, ws()), eq(sequenceSteps.status, "scheduled"), sql`${sequenceSteps.scheduledFor} <= ${at}`))
      .orderBy(asc(sequenceSteps.scheduledFor), asc(sequenceSteps.id))
      .all();
  }

  function personHasReplyOrBounce(target: Reader, personId: number): { reply: boolean; bounce: boolean } {
    const rows = target.select().from(replies).where(and(eq(replies.workspaceId, ws()), eq(replies.personId, personId))).all();
    return { reply: rows.some((row) => row.outcome !== "hard_bounce"), bounce: rows.some((row) => row.outcome === "hard_bounce") };
  }

  function claimSequenceSend(
    input: { stepId: number; providerName: string; mode: SendMode; now: string; maxPerDay: number; senderInboxId?: number | null },
    ctx: Context & { runId: number },
  ): { ok: true; send: Send; step: SequenceStep; sequence: Sequence } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "send", "send.claim", (tx, log) => {
      const step = tx.select().from(sequenceSteps).where(and(eq(sequenceSteps.id, idSchema.parse(input.stepId)), eq(sequenceSteps.workspaceId, ws()))).get();
      if (!step) {
        log({ outcome: "rejected", details: { reason: "sequence step not found", stepId: input.stepId } });
        return { ok: false as const, code: "not_found", detail: "sequence step not found" };
      }
      const existing = tx.select().from(sends).where(and(eq(sends.sequenceStepId, step.id), eq(sends.workspaceId, ws()))).get();
      if (existing) {
        log({ outcome: "duplicate", entityId: existing.id, details: { reason: "sequence step already has a send", stepId: step.id } });
        return { ok: false as const, code: "already_sent", detail: "this sequence step already has a send" };
      }
      if (step.status !== "scheduled") {
        log({ outcome: "held", details: { reason: `step is ${step.status}`, stepId: step.id } });
        return { ok: false as const, code: "not_due", detail: `step is ${step.status}` };
      }
      const sequence = sequenceById(tx, step.sequenceId);
      if (!sequence || sequence.status !== "active") {
        log({ outcome: "held", details: { reason: `sequence is ${sequence?.status ?? "missing"}`, stepId: step.id } });
        return { ok: false as const, code: "sequence_inactive", detail: `sequence is ${sequence?.status ?? "missing"}` };
      }
      if (!isNamedApprover(sequence.approverName)) {
        log({ outcome: "rejected", details: { reason: "approval_required", stepId: step.id } });
        return { ok: false as const, code: "approval_required", detail: "sequence has no named approver" };
      }
      const draft = tx.select().from(drafts).where(eq(drafts.id, sequence.draftId)).get();
      const account = tx.select().from(accounts).where(eq(accounts.id, sequence.accountId)).get();
      const person = tx.select().from(people).where(eq(people.id, sequence.personId)).get();
      if (!draft || !account || !person) {
        log({ outcome: "held", details: { reason: "contact not found", stepId: step.id } });
        return { ok: false as const, code: "contact_not_eligible", detail: "contact not found" };
      }
      const blocked = findPersonSuppression(tx, account, person.email);
      if (blocked) {
        cancelActiveSequences(tx, ctx, writeEvent, { personId: person.id, reason: "suppression" });
        log({ outcome: "suppressed", details: { reason: `suppressed ${blocked.type} ${blocked.value}`, stepId: step.id, sequenceId: sequence.id } });
        return { ok: false as const, code: "suppressed", detail: `suppressed ${blocked.type} ${blocked.value}` };
      }
      const history = personHasReplyOrBounce(tx, person.id);
      if (history.bounce) {
        cancelActiveSequences(tx, ctx, writeEvent, { personId: person.id, reason: "bounce" });
        log({ outcome: "held", details: { reason: "hard bounce already logged", stepId: step.id } });
        return { ok: false as const, code: "canceled_on_bounce", detail: "hard bounce already logged" };
      }
      if (history.reply) {
        cancelActiveSequences(tx, ctx, writeEvent, { personId: person.id, reason: "reply" });
        log({ outcome: "held", details: { reason: "reply already logged", stepId: step.id } });
        return { ok: false as const, code: "canceled_on_reply", detail: "reply already logged" };
      }
      if (!person.email || person.emailVerificationStatus !== "valid") {
        log({ outcome: "held", details: { reason: `email verification is ${person.emailVerificationStatus}`, stepId: step.id } });
        return { ok: false as const, code: "contact_not_eligible", detail: `email verification is ${person.email ? person.emailVerificationStatus : "missing"}` };
      }
      if (step.stepNumber > 1) {
        const prev = tx
          .select()
          .from(sequenceSteps)
          .where(and(eq(sequenceSteps.sequenceId, sequence.id), eq(sequenceSteps.stepNumber, step.stepNumber - 1)))
          .get();
        if (!prev || (prev.status !== "sent" && prev.status !== "dry_run_logged")) {
          log({ outcome: "held", details: { reason: "previous touch has not sent", stepId: step.id } });
          return { ok: false as const, code: "not_due", detail: "previous touch has not sent" };
        }
      }
      const used = sendsOn(tx, input.now.slice(0, 10));
      if (used >= input.maxPerDay) {
        log({ outcome: "held", details: { reason: `daily cap ${input.maxPerDay} reached`, stepId: step.id } });
        return { ok: false as const, code: "cap_reached", detail: `daily cap ${input.maxPerDay} reached (${used} today)` };
      }

      const live = input.mode === "live";
      const send = tx
        .insert(sends)
        .values({
          workspaceId: ws(),
          draftId: draft.id,
          runId: ctx.runId,
          providerName: input.providerName,
          mode: input.mode,
          recipientEmail: person.email,
          subject: step.subject,
          finalBody: withUnsubscribe(step.body),
          providerMessageId: live ? null : `dry-run-step-${step.id}`,
          status: live ? "failed" : "dry_run_logged",
          errorMessage: live ? SEND_IN_PROGRESS : null,
          sentAt: input.now,
          sequenceStepId: step.id,
          senderInboxId: input.senderInboxId ?? null,
        })
        .returning()
        .get();
      if (!live) completeSequenceStep(tx, ctx, send, input.now);
      log({
        outcome: live ? "started" : "created",
        entityId: send.id,
        details: { reason: `${input.mode} sequence send to ${send.recipientEmail}`, draftId: send.draftId, sequenceId: sequence.id, stepNumber: step.stepNumber, approverName: sequence.approverName },
      });
      return { ok: true as const, send, step, sequence };
    });
  }

  function completeSequenceStep(tx: Tx, ctx: Context, send: Send, at: string) {
    if (!send.sequenceStepId) return;
    const step = tx.select().from(sequenceSteps).where(eq(sequenceSteps.id, send.sequenceStepId)).get();
    if (!step) return;
    const status = send.status === "dry_run_logged" ? "dry_run_logged" : "sent";
    tx.update(sequenceSteps).set({ status, sendId: send.id, sentAt: at }).where(eq(sequenceSteps.id, step.id)).run();
    if (step.stepNumber === 1) {
      const draft = tx.select().from(drafts).where(eq(drafts.id, send.draftId)).get();
      if (draft?.status === "approved") tx.update(drafts).set({ status: "sent" }).where(eq(drafts.id, send.draftId)).run();
      if (send.senderInboxId) {
        tx.update(sequences).set({ senderInboxId: send.senderInboxId, updatedAt: at }).where(eq(sequences.id, step.sequenceId)).run();
      }
    }
    if (send.senderInboxId) recordInboxSend(tx, send.senderInboxId, at);
    writeEvent(tx, ctx, {
      entityType: "send",
      entityId: send.id,
      action: "email.sent",
      outcome: "completed",
      details: { reason: `${send.mode} sequence send recorded`, draftId: send.draftId, sequenceStepId: step.id, stepNumber: step.stepNumber, mode: send.mode },
    });
    const remaining = tx
      .select()
      .from(sequenceSteps)
      .where(and(eq(sequenceSteps.sequenceId, step.sequenceId), eq(sequenceSteps.status, "scheduled")))
      .all();
    if (remaining.length === 0) {
      tx.update(sequences).set({ status: "completed", updatedAt: at }).where(eq(sequences.id, step.sequenceId)).run();
    }
  }

  function finalizeSequenceSend(sendId: number, result: { messageId: string } | { error: string }, ctx: Context, at: string): Send {
    return mutate(ctx, "send", "send.finalize", (tx, log) => {
      const ok = "messageId" in result;
      const send = tx
        .update(sends)
        .set(ok ? { status: "sent", providerMessageId: result.messageId, errorMessage: null, sentAt: at } : { status: "failed", errorMessage: result.error.slice(0, 500) || "send failed" })
        .where(and(eq(sends.id, sendId), eq(sends.errorMessage, SEND_IN_PROGRESS)))
        .returning()
        .get();
      if (!send) throw new Error(`send ${sendId} is not in progress`);
      if (ok) completeSequenceStep(tx, ctx, send, at);
      else if (send.sequenceStepId) {
        tx.update(sequenceSteps).set({ status: "failed" }).where(eq(sequenceSteps.id, send.sequenceStepId)).run();
      }
      log({ outcome: ok ? "completed" : "failed", entityId: send.id, details: { reason: ok ? "live sequence send accepted" : send.errorMessage, draftId: send.draftId } });
      return send;
    });
  }

  function rescheduleStep(stepId: number, scheduledFor: string, ctx: Context): SequenceStep {
    return mutate(ctx, "send", "sequence.reschedule", (tx, log) => {
      const step = tx.update(sequenceSteps).set({ scheduledFor }).where(and(eq(sequenceSteps.id, stepId), eq(sequenceSteps.status, "scheduled"))).returning().get();
      if (!step) throw new Error("sequence step is not scheduled");
      log({ outcome: "updated", entityId: step.id, details: { reason: `rescheduled step ${step.stepNumber}`, scheduledFor } });
      return step;
    });
  }

  function reconcileScheduledSends(ctx: Context, at: string): number {
    return mutate(ctx, "send", "sequence.reconcile", (tx, log) => {
      const due = tx.select().from(sequenceSteps).where(and(eq(sequenceSteps.workspaceId, ws()), eq(sequenceSteps.status, "scheduled"))).all();
      let n = 0;
      for (const step of due) {
        const send = tx.select().from(sends).where(eq(sends.sequenceStepId, step.id)).get();
        if (send && (send.status === "sent" || send.status === "dry_run_logged")) {
          completeSequenceStep(tx, ctx, send, send.sentAt || at);
          n += 1;
        }
      }
      log({ outcome: n ? "updated" : "completed", details: { reason: `reconciled ${n} sequence sends` } });
      return n;
    });
  }

  return {
    getWorkspaceSendSettings,
    upsertWorkspaceSendSettings,
    enrollSequence,
    getSequence: (id: number) => sequenceById(db, idSchema.parse(id)),
    getSequenceForDraft: (draftId: number) => sequenceForDraft(db, idSchema.parse(draftId)),
    listSequences: () => db.select().from(sequences).where(eq(sequences.workspaceId, ws())).orderBy(desc(sequences.id)).all(),
    listSequenceSteps: (sequenceId?: number) =>
      sequenceId === undefined
        ? db.select().from(sequenceSteps).where(eq(sequenceSteps.workspaceId, ws())).orderBy(asc(sequenceSteps.sequenceId), asc(sequenceSteps.stepNumber)).all()
        : stepsFor(db, idSchema.parse(sequenceId)),
    listDueSteps,
    lastWorkspaceSend: () => lastWorkspaceSend(db),
    countWorkspaceSendsOn: (day: string) => sendsOn(db, day),
    pauseSequence: (id: number, ctx: Context) => setSequenceStatus(id, "paused", ctx),
    resumeSequence: (id: number, ctx: Context) => setSequenceStatus(id, "active", ctx),
    cancelSequence: (id: number, ctx: Context) => setSequenceStatus(id, "canceled_manual", ctx),
    claimSequenceSend,
    finalizeSequenceSend,
    rescheduleStep,
    reconcileScheduledSends,
    personHasReplyOrBounce: (personId: number) => personHasReplyOrBounce(db, personId),
    cancelSequencesForContact: (
      input: { personId?: number | null; domain?: string | null; email?: string | null; reason: SequenceCancelReason },
      ctx: Context,
    ) =>
      mutate(ctx, "send", "sequence_canceled", (tx, log) => {
        const n = cancelActiveSequences(tx, ctx, writeEvent, input);
        log({ outcome: n ? "held" : "completed", details: { ...input, reason: `canceled ${n} sequences` } });
        return n;
      }),
  };
}
