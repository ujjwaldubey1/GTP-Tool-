import { getStore } from "../db";
import type { Repository, SenderInbox } from "../db";
import { computeEffectiveDailyCap } from "./warmup";
import { isNamedApprover } from "../db/outbound";
import type { CreateInboxInput } from "../db/deliverability";
import type { SenderInboxStatus } from "../domain/constants";

export type InboxOptions = { repo?: Repository; actor?: string };

export { computeEffectiveDailyCap };

export function createSenderInbox(input: CreateInboxInput, options: InboxOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  return repo.createSenderInbox(input, { actor });
}

export function listSenderInboxes(options: InboxOptions = {}) {
  return (options.repo ?? getStore().repo).listSenderInboxes();
}

export function pauseSenderInbox(inboxId: number, options: InboxOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  return repo.pauseSenderInbox(inboxId, { actor });
}

export function resumeSenderInbox(inboxId: number, input: { operatorName: string; reason: string; restoreStatus?: "active" | "warming" }, options: InboxOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? input.operatorName;
  if (!isNamedApprover(input.operatorName)) return { ok: false as const, code: "operator_required", detail: "enter the operator's name" };
  return repo.resumeSenderInbox(inboxId, input, { actor });
}

export type SelectInboxResult =
  | { ok: true; fallback: true }
  | { ok: true; fallback: false; inbox: SenderInbox }
  | { ok: false; code: "inbox_unavailable" | "inbox_paused" | "inbox_capped" | "inbox_gap"; detail: string };

export function selectNextSenderInbox(
  _workspaceId: string | undefined,
  options: InboxOptions & { stickyInboxId?: number | null; now?: Date; minGapSeconds?: number } = {},
): SelectInboxResult {
  const repo = options.repo ?? getStore().repo;
  const inboxes = repo.listSenderInboxes();
  if (inboxes.length === 0) return { ok: true, fallback: true };

  const now = options.now ?? new Date();
  const minGapMs = Math.max(0, options.minGapSeconds ?? 0) * 1000;
  const day = now.toISOString().slice(0, 10);

  const eligible = (inbox: SenderInbox) => {
    const cap = computeEffectiveDailyCap(inbox, now);
    if (cap <= 0) return { ok: false as const, code: "inbox_paused" as const, detail: `${inbox.email} is ${inbox.status}` };
    const used = repo.inboxSendsOn(inbox.id, day);
    if (used >= cap) return { ok: false as const, code: "inbox_capped" as const, detail: `${inbox.email} reached its daily cap of ${cap}` };
    if (inbox.lastSentAt && now.getTime() - Date.parse(inbox.lastSentAt) < minGapMs) {
      return { ok: false as const, code: "inbox_gap" as const, detail: `${inbox.email} is inside the pacing gap` };
    }
    return { ok: true as const };
  };

  if (options.stickyInboxId) {
    const sticky = inboxes.find((inbox) => inbox.id === options.stickyInboxId);
    if (!sticky) return { ok: false, code: "inbox_unavailable", detail: "sticky sender inbox is missing" };
    const check = eligible(sticky);
    if (!check.ok) return check;
    return { ok: true, fallback: false, inbox: sticky };
  }

  const ranked = inboxes
    .filter((inbox) => eligible(inbox).ok)
    .sort((a, b) => {
      const aAt = a.lastSentAt ? Date.parse(a.lastSentAt) : 0;
      const bAt = b.lastSentAt ? Date.parse(b.lastSentAt) : 0;
      if (aAt !== bAt) return aAt - bAt;
      return a.id - b.id;
    });
  if (!ranked[0]) return { ok: false, code: "inbox_unavailable", detail: "no sender inbox is eligible right now" };
  return { ok: true, fallback: false, inbox: ranked[0] };
}

export function inboxWarmupLabel(inbox: SenderInbox, now: Date = new Date()): string {
  const cap = computeEffectiveDailyCap(inbox, now);
  if (inbox.status !== "warming" || !inbox.warmupStartedAt) return `${inbox.status} · ${cap}/day`;
  const day = Math.max(0, Math.floor((now.getTime() - Date.parse(inbox.warmupStartedAt)) / 86_400_000));
  return `Day ${day} · ${cap}/day`;
}

export function isSendableStatus(status: SenderInboxStatus) {
  return status === "active" || status === "warming";
}
