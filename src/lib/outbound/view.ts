import type { Approval, Reply, Repository, Send } from "../db";
import type { DraftRow } from "../drafting/view";
import { isLiveSendEnabled, readSendCap } from "./providers";

export type ApprovedRow = DraftRow & { approval: Approval; send: Send | null };
export type RejectedRow = DraftRow & { approval: Approval };
export type SentRow = { send: Send; draft: DraftRow; approval: Approval; replies: Reply[] };
export type OutboundView = {
  pending: DraftRow[];
  approved: ApprovedRow[];
  rejected: RejectedRow[];
  sent: SentRow[];
  liveSend: boolean;
  maxPerDay: number;
  sentToday: number;
  sequencedDraftIds: number[];
};

export function loadOutboundView(repo: Repository, drafts: DraftRow[], demo: boolean): OutboundView {
  const approvals = new Map(repo.listApprovals().map((a) => [a.draftId, a]));
  const sends = repo.listSends();
  const sendByDraft = new Map<number, Send>();
  for (const send of [...sends].sort((a, b) => a.id - b.id)) {
    if (!sendByDraft.has(send.draftId)) sendByDraft.set(send.draftId, send);
  }
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const replies = repo.listReplies();
  return {
    pending: drafts.filter((d) => d.status === "pending_review").reverse(),
    approved: drafts.filter((d) => d.status === "approved" && approvals.has(d.id)).map((d) => ({ ...d, approval: approvals.get(d.id)!, send: sendByDraft.get(d.id) ?? null })),
    rejected: drafts.filter((d) => d.status === "rejected" && approvals.has(d.id)).map((d) => ({ ...d, approval: approvals.get(d.id)! })),
    sent: sends.flatMap((send) => {
      const draft = byId.get(send.draftId);
      const approval = approvals.get(send.draftId);
      return draft && approval ? [{ send, draft, approval, replies: replies.filter((r) => r.sendId === send.id) }] : [];
    }),
    liveSend: !demo && isLiveSendEnabled(),
    maxPerDay: readSendCap(process.env.MAX_SENDS_PER_DAY),
    sentToday: repo.countSendsToday(),
    sequencedDraftIds: repo.listSequences().map((sequence) => sequence.draftId),
  };
}
