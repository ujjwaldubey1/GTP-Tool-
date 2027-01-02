import { syncSuppressionFromBrain } from "../brain/loader";
import { getStore } from "../db";
import { blockOutcome, type SendBlock } from "../db/outbound";
import { UNSUBSCRIBE_LINE } from "../domain/constants";
import { overlayWorkspaceSecrets } from "../security/crypto";
import { latestCriticalDns } from "../deliverability/dns-health";
import { selectNextSenderInbox } from "../deliverability/inboxes";
import { DryRunSendProvider, getSendProvider, isLiveSendEnabled, readSendCap } from "./providers";
import type { OutboundOptions, SendProvider, SendResult } from "./types";
import { checkWorkspacePlanQuota } from "../billing/plans";
import { getActiveWorkspaceId } from "../workspace/context";

export type SendOptions = OutboundOptions & {
  provider?: SendProvider;
  env?: Record<string, string | undefined>;
  brainDir?: string;
  /** Forces dry-run regardless of ENABLE_LIVE_SEND. */
  dryRun?: boolean;
};

/** Sends one approved draft after rechecking every guardrail. */
export async function sendApprovedDraft(draftId: number, options: SendOptions = {}): Promise<SendResult> {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const env = overlayWorkspaceSecrets(options.env ?? process.env, { repo, env: options.env ?? process.env });
  const maxPerDay = readSendCap(env.MAX_SENDS_PER_DAY);

  const block = (code: SendBlock, detail: string): SendResult => {
    repo.recordDecision(
      { entityType: "send", action: code === "cap_reached" ? "cap_reached" : "send.blocked", outcome: blockOutcome(code), reason: `${code}: ${detail}`, details: { code, draftId } },
      { actor },
    );
    return { ok: false, code, detail };
  };

  if (!Number.isInteger(draftId) || draftId < 1) return block("approval_required", "draft not found");
  syncSuppressionFromBrain({ repo, actor, dir: options.brainDir });

  const precheck = repo.checkSend(draftId, maxPerDay);
  if (!precheck.ok) return block(precheck.code, precheck.detail);

  const settings = repo.getWorkspaceSendSettings();
  if (settings.bounceBreakerPaused) return block("bounce_breaker", "workspace bounce circuit breaker is paused until a human resumes it");

  const live = !options.dryRun && isLiveSendEnabled(env);
  if (live) {
    const planGate = checkWorkspacePlanQuota(getActiveWorkspaceId(), "send", { repo, actor });
    if (!planGate.ok) return block(planGate.code === "plan_live_send_disabled" ? "plan_live_send_disabled" : "plan_quota_exceeded", planGate.reason);
  }
  const selected = selectNextSenderInbox(undefined, { repo, now: new Date(), minGapSeconds: settings.minGapSeconds });
  if (!selected.ok) return block("inbox_unavailable", selected.detail);
  const senderInboxId = selected.fallback ? null : selected.inbox.id;
  if (live && !selected.fallback) {
    const critical = latestCriticalDns(repo, selected.inbox.domain);
    if (critical) return block("dns_critical", `DNS health is critical for ${selected.inbox.domain}`);
  }
  let provider: SendProvider;
  try {
    if (!live) provider = new DryRunSendProvider();
    else provider = options.provider ?? getSendProvider(env);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "send provider unavailable";
    repo.recordDecision({ entityType: "send", action: "send.blocked", outcome: "failed", reason: `provider_unavailable: ${detail}`, details: { code: "provider_unavailable", draftId } }, { actor });
    return { ok: false, code: "provider_unavailable", detail };
  }

  const run = repo.startRun("sending", { actor }, { target: `draft ${draftId}`, provider: provider.name, mode: provider.mode });
  const ctx = { actor, runId: run.id };
  const finish = (status: "completed" | "failed", created: number, error?: string) =>
    repo.finishRun({ id: run.id, status, createdCount: created, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0, ...(error ? { error: error.slice(0, 500) } : {}) }, { actor });

  try {
    const claim = repo.claimSend({ draftId, providerName: provider.name, mode: provider.mode, maxPerDay, senderInboxId }, ctx);
    if (!claim.ok) {
      finish("completed", 0);
      return block(claim.code, claim.detail);
    }
    const { send } = claim;
    if (!send.finalBody.endsWith(`\n\n${UNSUBSCRIBE_LINE}`)) throw new Error("missing unsubscribe line");
    const email = {
      to: send.recipientEmail,
      subject: send.subject,
      text: send.finalBody,
      idempotencyKey: `gtm-agent-draft-${draftId}`,
      ...(selected.fallback ? {} : { from: selected.inbox.email }),
    };

    if (provider.mode === "dry_run") {
      await provider.send(email);
      finish("completed", 1);
      return { ok: true, send };
    }

    let result: { messageId: string } | { error: string };
    try {
      result = await provider.send(email);
      if (!result.messageId) result = { error: "provider returned no message id" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      result = { error: /^(resend returned HTTP \d+|request timed out|network error|HTTP \d+: non-JSON response)$/.test(message) ? message : "send provider failed" };
    }
    const done = repo.finalizeSend(send.id, result, ctx);
    if (done.status === "failed") {
      finish("failed", 0, done.errorMessage!);
      return { ok: false, code: "send_failed", detail: done.errorMessage!, send: done };
    }
    finish("completed", 1);
    return { ok: true, send: done };
  } catch (error) {
    repo.logFailure(ctx, "send", "send.run", error);
    finish("failed", 0);
    throw error;
  }
}
