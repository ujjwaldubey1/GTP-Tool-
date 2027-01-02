import type { SenderInbox } from "../db";

/** Pure warmup cap. Paused inboxes cannot send. */
export function computeEffectiveDailyCap(
  inbox: Pick<SenderInbox, "status" | "warmupStartedAt" | "baseDailyCap" | "rampStepPerDay" | "maxDailyCap">,
  now: Date,
): number {
  if (inbox.status === "paused_bounce" || inbox.status === "paused_manual") return 0;
  if (inbox.status === "active") return inbox.maxDailyCap;
  if (inbox.status === "warming" && inbox.warmupStartedAt) {
    const elapsed = Math.max(0, Math.floor((now.getTime() - Date.parse(inbox.warmupStartedAt)) / 86_400_000));
    return Math.min(inbox.maxDailyCap, inbox.baseDailyCap + elapsed * inbox.rampStepPerDay);
  }
  return inbox.maxDailyCap;
}
