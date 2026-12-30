import { getStore } from "../db";
import { LIMITS, REPLY_OUTCOMES } from "../domain/constants";
import { normalizeTimestamp, nowUtc } from "../domain/normalize";
import type { OutboundOptions, ReplyInput, ReplyResult } from "./types";

/** Logs a reply. Opt-outs suppress the recipient and hard bounces invalidate the email in the same transaction. */
export function logReply(sendId: number, input: ReplyInput, options: OutboundOptions = {}): ReplyResult {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const refuse = (code: string, detail: string): ReplyResult => {
    repo.recordDecision({ entityType: "reply", action: "reply.log", outcome: "rejected", reason: `${code}: ${detail}`, details: { code, sendId } }, { actor });
    return { ok: false, code, detail };
  };

  if (!Number.isInteger(sendId) || sendId < 1) return refuse("not_found", "send not found");
  if (!REPLY_OUTCOMES.includes(input?.outcome)) return refuse("invalid_outcome", "unknown reply outcome");
  const now = nowUtc();
  const receivedAt = input.receivedAt ? normalizeTimestamp(input.receivedAt) : now;
  if (!receivedAt) return refuse("invalid_received_at", "received_at must be an ISO timestamp");
  if (Date.parse(receivedAt) > Date.parse(now) + 5 * 60_000) return refuse("invalid_received_at", "received_at is in the future");
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > LIMITS.descriptionMax) return refuse("notes_too_long", `notes exceed ${LIMITS.descriptionMax} characters`);

  return repo.recordReply({ sendId, outcome: input.outcome, notes: notes || null, receivedAt }, { actor });
}
