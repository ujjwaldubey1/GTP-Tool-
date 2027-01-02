import { syncSuppressionFromBrain } from "../brain/loader";
import { getStore, type Repository } from "../db";
import { SEQUENCE_LIMITS } from "../domain/constants";
import { overlayWorkspaceSecrets } from "../security/crypto";
import { getActiveWorkspaceId, runWithWorkspace } from "../workspace/context";
import { latestCriticalDns } from "../deliverability/dns-health";
import { selectNextSenderInbox } from "../deliverability/inboxes";
import { DryRunSendProvider, getSendProvider, isLiveSendEnabled } from "./providers";
import { checkWorkspacePlanQuota } from "../billing/plans";
import { addUtcDays, isWithinSendWindow, nextSendWindowStart, toUtcIso } from "./window";
import type { OutboundOptions, SendProvider } from "./types";

export type QueueOptions = OutboundOptions & {
  provider?: SendProvider;
  env?: Record<string, string | undefined>;
  brainDir?: string;
  now?: Date;
  dryRun?: boolean;
  /** Manual UI/CLI dispatch can run even when auto_send_enabled is false. */
  manual?: boolean;
};

export type QueueResult = {
  sent: number;
  deferred: number;
  canceled: number;
  skipped: number;
  details: string[];
};

function gapMs(seconds: number) {
  return Math.max(0, seconds) * 1000;
}

/** Dispatches due sequence steps after the seven pre-send checks. */
export async function processSendQueue(workspaceId?: string, options: QueueOptions = {}): Promise<QueueResult> {
  const run = () => processOneWorkspace(options);
  return workspaceId ? runWithWorkspace(workspaceId, run) : run();
}

export async function processAllWorkspaceQueues(options: QueueOptions = {}): Promise<QueueResult & { workspaces: number }> {
  const repo = options.repo ?? getStore().repo;
  const totals: QueueResult & { workspaces: number } = { sent: 0, deferred: 0, canceled: 0, skipped: 0, details: [], workspaces: 0 };
  for (const workspace of repo.listWorkspaces()) {
    totals.workspaces += 1;
    const result = await processSendQueue(workspace.id, { ...options, repo });
    totals.sent += result.sent;
    totals.deferred += result.deferred;
    totals.canceled += result.canceled;
    totals.skipped += result.skipped;
    totals.details.push(...result.details.map((line) => `${workspace.id}: ${line}`));
  }
  return totals;
}

async function processOneWorkspace(options: QueueOptions): Promise<QueueResult> {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const now = options.now ?? new Date();
  const at = toUtcIso(now);
  const result: QueueResult = { sent: 0, deferred: 0, canceled: 0, skipped: 0, details: [] };
  const settings = repo.getWorkspaceSendSettings();

  repo.reconcileScheduledSends({ actor }, at);
  syncSuppressionFromBrain({ repo, actor, dir: options.brainDir });

  if (!options.manual && !settings.autoSendEnabled) {
    result.skipped += 1;
    result.details.push("auto_send_enabled is false");
    return result;
  }

  if (settings.bounceBreakerPaused) {
    result.skipped += 1;
    result.details.push("workspace bounce circuit breaker is paused");
    return result;
  }

  if (!isWithinSendWindow(now, settings)) {
    const due = repo.listDueSteps(at);
    result.deferred += due.length;
    result.details.push("outside send window");
    return result;
  }

  const env = overlayWorkspaceSecrets(options.env ?? process.env, { repo, env: options.env ?? process.env });
  const live = !options.dryRun && isLiveSendEnabled(env);
  if (live) {
    const planGate = checkWorkspacePlanQuota(getActiveWorkspaceId(), "send", { repo, actor });
    if (!planGate.ok) {
      result.details.push(planGate.reason);
      result.skipped += 1;
      return result;
    }
  }
  let provider: SendProvider;
  try {
    provider = live ? options.provider ?? getSendProvider(env) : new DryRunSendProvider();
  } catch (error) {
    result.details.push(error instanceof Error ? error.message : "send provider unavailable");
    result.skipped += 1;
    return result;
  }

  const run = repo.startRun("sending", { actor }, { target: "send-queue", provider: provider.name, mode: provider.mode, at });
  const ctx = { actor, runId: run.id };

  try {
    const due = repo.listDueSteps(at);
    for (const step of due) {
      const sequence = repo.getSequence(step.sequenceId);
      if (!sequence || sequence.status !== "active") {
        result.skipped += 1;
        continue;
      }

      const last = repo.lastWorkspaceSend();
      if (last && now.getTime() - Date.parse(last.sentAt) < gapMs(settings.minGapSeconds)) {
        result.deferred += 1;
        result.details.push(`pacing gap after send ${last.id}`);
        break;
      }

      if (repo.countWorkspaceSendsOn(at.slice(0, 10)) >= settings.maxSendsPerDay) {
        result.deferred += 1;
        result.details.push("daily cap reached");
        break;
      }

      const selected = selectNextSenderInbox(undefined, {
        repo,
        stickyInboxId: step.stepNumber > 1 ? sequence.senderInboxId : null,
        now,
        minGapSeconds: settings.minGapSeconds,
      });
      if (!selected.ok) {
        result.deferred += 1;
        result.details.push(selected.detail);
        continue;
      }
      if (live && !selected.fallback) {
        const critical = latestCriticalDns(repo, selected.inbox.domain);
        if (critical) {
          result.skipped += 1;
          result.details.push(`DNS health is critical for ${selected.inbox.domain}`);
          continue;
        }
      }

      const claim = repo.claimSequenceSend(
        {
          stepId: step.id,
          providerName: provider.name,
          mode: provider.mode,
          now: at,
          maxPerDay: settings.maxSendsPerDay,
          senderInboxId: selected.fallback ? null : selected.inbox.id,
        },
        ctx,
      );
      if (!claim.ok) {
        if (claim.code === "already_sent") {
          result.skipped += 1;
          continue;
        }
        if (claim.code === "suppressed" || claim.code === "canceled_on_reply" || claim.code === "canceled_on_bounce") {
          result.canceled += 1;
          result.details.push(claim.detail);
          continue;
        }
        if (claim.code === "cap_reached") {
          result.deferred += 1;
          result.details.push(claim.detail);
          break;
        }
        result.skipped += 1;
        result.details.push(`${claim.code}: ${claim.detail}`);
        continue;
      }

      const email = {
        to: claim.send.recipientEmail,
        subject: claim.send.subject,
        text: claim.send.finalBody,
        idempotencyKey: `gtm-sequence-step-${claim.step.id}`,
        ...(selected.fallback ? {} : { from: selected.inbox.email }),
      };

      if (provider.mode === "dry_run") {
        await provider.send(email);
      } else {
        let sendResult: { messageId: string } | { error: string };
        try {
          const sent = await provider.send(email);
          sendResult = sent.messageId ? sent : { error: "provider returned no message id" };
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          sendResult = { error: /^(resend returned HTTP \d+|request timed out|network error|HTTP \d+: non-JSON response|smtp send failed)$/.test(message) ? message : "send provider failed" };
        }
        repo.finalizeSequenceSend(claim.send.id, sendResult, ctx, at);
        if ("error" in sendResult) {
          result.skipped += 1;
          result.details.push(sendResult.error);
          continue;
        }
      }

      rescheduleFollowing(repo, claim.sequence.id, claim.step.stepNumber, now, settings, actor);
      result.sent += 1;
      result.details.push(`step ${claim.step.stepNumber} ${provider.mode} to ${claim.send.recipientEmail}`);
      if (settings.minGapSeconds > 0) break;
    }
    repo.finishRun({ id: run.id, status: "completed", createdCount: result.sent, duplicateCount: 0, rejectedCount: 0, suppressedCount: result.canceled }, { actor });
  } catch (error) {
    repo.logFailure(ctx, "send", "queue.process", error);
    repo.finishRun({ id: run.id, status: "failed", createdCount: result.sent, duplicateCount: 0, rejectedCount: 0, suppressedCount: result.canceled, error: error instanceof Error ? error.message.slice(0, 500) : "queue failed" }, { actor });
    throw error;
  }
  return result;
}

function rescheduleFollowing(
  repo: Repository,
  sequenceId: number,
  sentStep: number,
  sentAt: Date,
  settings: ReturnType<Repository["getWorkspaceSendSettings"]>,
  actor: string,
) {
  const steps = repo.listSequenceSteps(sequenceId).filter((step) => step.status === "scheduled" && step.stepNumber > sentStep);
  for (const step of steps) {
    const delay = step.delayDays || (step.stepNumber === 2 ? SEQUENCE_LIMITS.touch2DelayDays : SEQUENCE_LIMITS.touch3DelayDays);
    const when = nextSendWindowStart(addUtcDays(sentAt, delay), settings);
    repo.rescheduleStep(step.id, toUtcIso(when), { actor });
  }
}
