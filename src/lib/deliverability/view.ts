import type { DomainHealthCheck, Repository, SenderInbox } from "../db";
import { computeEffectiveDailyCap } from "./warmup";
import { inboxWarmupLabel } from "./inboxes";

export type InboxRow = SenderInbox & {
  effectiveDailyCap: number;
  warmupLabel: string;
  sendsToday: number;
  bounceRate: number;
};

export type DeliverabilityView = {
  inboxes: InboxRow[];
  latestChecks: DomainHealthCheck[];
  workspacePaused: boolean;
  workspaceSends: number;
  workspaceBounces: number;
  workspaceBounceRate: number;
  pausedInboxes: InboxRow[];
};

export function loadDeliverabilityView(repo: Repository, now: Date = new Date()): DeliverabilityView {
  const day = now.toISOString().slice(0, 10);
  const inboxes = repo.listSenderInboxes().map((inbox) => {
    const bounceRate = inbox.sendsTotal ? inbox.hardBouncesTotal / inbox.sendsTotal : 0;
    return {
      ...inbox,
      effectiveDailyCap: computeEffectiveDailyCap(inbox, now),
      warmupLabel: inboxWarmupLabel(inbox, now),
      sendsToday: repo.inboxSendsOn(inbox.id, day),
      bounceRate,
    };
  });
  const latestByDomain = new Map<string, DomainHealthCheck>();
  for (const check of repo.listDomainHealthChecks()) {
    if (!latestByDomain.has(check.domain)) latestByDomain.set(check.domain, check);
  }
  const totals = repo.workspaceBounceTotals();
  return {
    inboxes,
    latestChecks: [...latestByDomain.values()],
    workspacePaused: repo.getWorkspaceSendSettings().bounceBreakerPaused,
    workspaceSends: totals.sendsTotal,
    workspaceBounces: totals.hardBouncesTotal,
    workspaceBounceRate: totals.sendsTotal ? totals.hardBouncesTotal / totals.sendsTotal : 0,
    pausedInboxes: inboxes.filter((inbox) => inbox.status === "paused_bounce"),
  };
}
