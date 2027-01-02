import { and, eq, inArray } from "drizzle-orm";
import type { EntityType, Outcome, SequenceCancelReason, SequenceStatus, SequenceStepStatus } from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import { getActiveWorkspaceId } from "../workspace/context";
import type { Tx } from "./client";
import type { Context } from "./repository";
import { accounts, people, sequenceSteps, sequences } from "./schema";

const CANCEL_STATUS: Record<SequenceCancelReason, SequenceStatus> = {
  reply: "canceled_on_reply",
  bounce: "canceled_on_bounce",
  suppression: "canceled_on_suppression",
  manual: "canceled_manual",
};

type WriteEvent = (
  tx: Tx,
  ctx: Context,
  event: { entityType: EntityType; entityId?: number | null; action: string; outcome: Outcome; details?: Record<string, unknown> },
) => unknown;

export function cancelStatus(reason: SequenceCancelReason): SequenceStatus {
  return CANCEL_STATUS[reason];
}

/** Cancels remaining scheduled steps for matching people or domains. Call inside the caller's transaction. */
export function cancelActiveSequences(
  tx: Tx,
  ctx: Context,
  writeEvent: WriteEvent,
  input: { personId?: number | null; domain?: string | null; email?: string | null; reason: SequenceCancelReason },
): number {
  const ws = getActiveWorkspaceId();
  const personIds = new Set<number>();
  if (input.personId) personIds.add(input.personId);

  if (input.email) {
    const email = input.email.trim().toLowerCase();
    for (const person of tx.select().from(people).where(and(eq(people.workspaceId, ws), eq(people.email, email))).all()) {
      personIds.add(person.id);
    }
  }

  if (input.domain) {
    const domain = input.domain.trim().toLowerCase();
    const matched = tx
      .select({ id: accounts.id, domain: accounts.domain })
      .from(accounts)
      .where(eq(accounts.workspaceId, ws))
      .all()
      .filter((row) => row.domain === domain || row.domain.endsWith(`.${domain}`));
    if (matched.length) {
      for (const person of tx
        .select()
        .from(people)
        .where(and(eq(people.workspaceId, ws), inArray(people.accountId, matched.map((row) => row.id))))
        .all()) {
        personIds.add(person.id);
      }
    }
  }

  if (personIds.size === 0) return 0;
  const status = CANCEL_STATUS[input.reason];
  const stepStatus = status as SequenceStepStatus;
  const now = nowUtc();
  const active = tx
    .select()
    .from(sequences)
    .where(and(eq(sequences.workspaceId, ws), inArray(sequences.personId, [...personIds]), inArray(sequences.status, ["active", "paused"])))
    .all();

  let canceled = 0;
  for (const sequence of active) {
    const scheduled = tx
      .select()
      .from(sequenceSteps)
      .where(and(eq(sequenceSteps.sequenceId, sequence.id), eq(sequenceSteps.status, "scheduled")))
      .all();
    for (const step of scheduled) {
      tx.update(sequenceSteps).set({ status: stepStatus }).where(eq(sequenceSteps.id, step.id)).run();
    }
    tx.update(sequences).set({ status, updatedAt: now }).where(eq(sequences.id, sequence.id)).run();
    writeEvent(tx, ctx, {
      entityType: "send",
      entityId: sequence.id,
      action: "sequence_canceled",
      outcome: "held",
      details: { reason: `sequence canceled on ${input.reason}`, sequenceId: sequence.id, personId: sequence.personId, cancelReason: input.reason, steps: scheduled.length },
    });
    canceled += 1;
  }
  return canceled;
}
