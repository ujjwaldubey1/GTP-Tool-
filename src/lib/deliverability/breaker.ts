import { getStore } from "../db";
import type { Repository } from "../db";
import { shouldTriggerBounceBreaker } from "./breaker-math";

export { shouldTriggerBounceBreaker };

/** Read-only evaluation used by the UI. The write path runs inside logReply. */
export function evaluateAndApplyBounceBreaker(workspaceId: string | undefined, inboxId?: number, options: { repo?: Repository } = {}) {
  void workspaceId;
  const repo = options.repo ?? getStore().repo;
  const inbox = inboxId ? repo.getSenderInbox(inboxId) : null;
  const workspace = repo.workspaceBounceTotals();
  return {
    inbox: inbox
      ? { triggered: shouldTriggerBounceBreaker(inbox.sendsTotal, inbox.hardBouncesTotal), sendsTotal: inbox.sendsTotal, hardBouncesTotal: inbox.hardBouncesTotal }
      : null,
    workspace: { triggered: shouldTriggerBounceBreaker(workspace.sendsTotal, workspace.hardBouncesTotal), ...workspace },
  };
}
