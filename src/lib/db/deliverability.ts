import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import {
  BOUNCE_BREAKER,
  INBOX_WARMUP_DEFAULTS,
  SENDER_INBOX_STATUSES,
  SENDER_PROVIDER_KINDS,
  type EntityType,
  type Outcome,
  type SenderInboxStatus,
  type SenderProviderKind,
} from "../domain/constants";
import { emailDomain, normalizeDomain, normalizeEmail, nowUtc } from "../domain/normalize";
import { idSchema } from "../domain/validation";
import { getActiveWorkspaceId } from "../workspace/context";
import type { Db, Tx } from "./client";
import { isNamedApprover } from "./outbound";
import type { Context } from "./repository";
import {
  domainHealthChecks,
  replies,
  senderInboxes,
  sends,
  sequences,
  workspaceSendSettings,
  type DomainHealthCheck,
  type SenderInbox,
} from "./schema";
import { shouldTriggerBounceBreaker } from "../deliverability/breaker-math";

type Reader = Db | Tx;
type Log = (event: { outcome: Outcome; entityId?: number | null; details?: Record<string, unknown> }) => void;

export type DeliverabilityDeps = {
  db: Db;
  mutate: <T>(ctx: Context, entityType: EntityType, action: string, body: (tx: Tx, log: Log) => T) => T;
  writeEvent: (tx: Tx, ctx: Context, event: { entityType: EntityType; entityId?: number | null; action: string; outcome: Outcome; details?: Record<string, unknown> }) => unknown;
};

export type CreateInboxInput = {
  email: string;
  displayName: string;
  providerKind: SenderProviderKind;
  status?: SenderInboxStatus;
  warmupStartedAt?: string | null;
  baseDailyCap?: number;
  rampStepPerDay?: number;
  maxDailyCap?: number;
};

export type DomainHealthInput = {
  domain: string;
  spfStatus: DomainHealthCheck["spfStatus"];
  spfRecord: string | null;
  dmarcStatus: DomainHealthCheck["dmarcStatus"];
  dmarcPolicy: string | null;
  dmarcRecord: string | null;
  dkimStatus: DomainHealthCheck["dkimStatus"];
  dkimSelectorMatched: string | null;
  overallStatus: DomainHealthCheck["overallStatus"];
  score: number;
  recommendations: string[];
  checkedAt: string;
};

export function recordInboxSend(tx: Tx, inboxId: number, at: string) {
  const inbox = tx.select().from(senderInboxes).where(eq(senderInboxes.id, inboxId)).get();
  if (!inbox) return;
  tx.update(senderInboxes)
    .set({
      sendsTotal: inbox.sendsTotal + 1,
      lastSentAt: at,
      updatedAt: at,
    })
    .where(eq(senderInboxes.id, inboxId))
    .run();
}

function pauseWorkspaceSequences(tx: Tx, now: string) {
  tx.update(sequences)
    .set({ status: "paused", updatedAt: now })
    .where(and(eq(sequences.workspaceId, getActiveWorkspaceId()), eq(sequences.status, "active")))
    .run();
}

function resumeBouncePausedSequences(tx: Tx, now: string) {
  tx.update(sequences)
    .set({ status: "active", updatedAt: now })
    .where(and(eq(sequences.workspaceId, getActiveWorkspaceId()), eq(sequences.status, "paused")))
    .run();
}

export function workspaceBounceTotals(target: Reader): { sendsTotal: number; hardBouncesTotal: number } {
  const ws = getActiveWorkspaceId();
  const sendsTotal =
    target
      .select({ n: count() })
      .from(sends)
      .where(and(eq(sends.workspaceId, ws), inArray(sends.status, ["sent", "dry_run_logged"])))
      .get()?.n ?? 0;
  const hardBouncesTotal =
    target
      .select({ n: count() })
      .from(replies)
      .where(and(eq(replies.workspaceId, ws), eq(replies.outcome, "hard_bounce")))
      .get()?.n ?? 0;
  return { sendsTotal, hardBouncesTotal };
}

export function applyBounceBreaker(
  tx: Tx,
  ctx: Context,
  writeEvent: DeliverabilityDeps["writeEvent"],
  input: { sendId: number; inboxId: number | null },
): { inboxPaused: boolean; workspacePaused: boolean } {
  const now = nowUtc();
  const ws = getActiveWorkspaceId();
  let inboxPaused = false;
  let workspacePaused = false;

  if (input.inboxId) {
    const inbox = tx.select().from(senderInboxes).where(and(eq(senderInboxes.id, input.inboxId), eq(senderInboxes.workspaceId, ws))).get();
    if (inbox) {
      const hardBouncesTotal = inbox.hardBouncesTotal + 1;
      tx.update(senderInboxes)
        .set({ hardBouncesTotal, updatedAt: now })
        .where(eq(senderInboxes.id, inbox.id))
        .run();
      if (shouldTriggerBounceBreaker(inbox.sendsTotal, hardBouncesTotal) && inbox.status !== "paused_bounce") {
        tx.update(senderInboxes).set({ status: "paused_bounce", updatedAt: now }).where(eq(senderInboxes.id, inbox.id)).run();
        writeEvent(tx, ctx, {
          entityType: "send",
          entityId: inbox.id,
          action: "bounce_circuit_breaker_triggered",
          outcome: "held",
          details: {
            reason: `inbox ${inbox.email} paused after ${hardBouncesTotal}/${inbox.sendsTotal} hard bounces`,
            inboxId: inbox.id,
            email: inbox.email,
            sendsTotal: inbox.sendsTotal,
            hardBouncesTotal,
            rate: inbox.sendsTotal ? hardBouncesTotal / inbox.sendsTotal : 0,
            sendId: input.sendId,
          },
        });
        inboxPaused = true;
      }
    }
  }

  const totals = workspaceBounceTotals(tx);
  if (shouldTriggerBounceBreaker(totals.sendsTotal, totals.hardBouncesTotal)) {
    const settings = tx.select().from(workspaceSendSettings).where(eq(workspaceSendSettings.workspaceId, ws)).get();
    if (settings) {
      tx.update(workspaceSendSettings).set({ bounceBreakerPaused: true, updatedAt: now }).where(eq(workspaceSendSettings.workspaceId, ws)).run();
    } else {
      tx.insert(workspaceSendSettings)
        .values({
          workspaceId: ws,
          autoSendEnabled: false,
          timezone: "UTC",
          sendWindowStartHour: 9,
          sendWindowEndHour: 17,
          weekdaysOnly: true,
          minGapSeconds: 180,
          maxSendsPerDay: 20,
          bounceBreakerPaused: true,
          updatedAt: now,
        })
        .run();
    }
    pauseWorkspaceSequences(tx, now);
    writeEvent(tx, ctx, {
      entityType: "send",
      entityId: input.sendId,
      action: "bounce_circuit_breaker_triggered",
      outcome: "held",
      details: {
        reason: `workspace paused after ${totals.hardBouncesTotal}/${totals.sendsTotal} hard bounces`,
        scope: "workspace",
        sendsTotal: totals.sendsTotal,
        hardBouncesTotal: totals.hardBouncesTotal,
        rate: totals.sendsTotal ? totals.hardBouncesTotal / totals.sendsTotal : 0,
        sendId: input.sendId,
      },
    });
    workspacePaused = true;
  }

  return { inboxPaused, workspacePaused };
}

export function createDeliverabilityRepository({ db, mutate }: DeliverabilityDeps) {
  const ws = () => getActiveWorkspaceId();

  function inboxById(target: Reader, id: number) {
    return target.select().from(senderInboxes).where(and(eq(senderInboxes.id, id), eq(senderInboxes.workspaceId, ws()))).get() ?? null;
  }

  function listSenderInboxes(): SenderInbox[] {
    return db.select().from(senderInboxes).where(eq(senderInboxes.workspaceId, ws())).orderBy(asc(senderInboxes.id)).all();
  }

  function createSenderInbox(input: CreateInboxInput, ctx: Context): { ok: true; inbox: SenderInbox } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "send", "inbox.create", (tx, log) => {
      const email = normalizeEmail(input.email);
      if (!email) {
        log({ outcome: "rejected", details: { reason: "invalid sender email" } });
        return { ok: false as const, code: "invalid_email", detail: "enter a valid sender email" };
      }
      const domain = normalizeDomain(emailDomain(email));
      if (!domain) {
        log({ outcome: "rejected", details: { reason: "invalid sender domain" } });
        return { ok: false as const, code: "invalid_domain", detail: "sender domain is invalid" };
      }
      const displayName = input.displayName.trim();
      if (!displayName) {
        log({ outcome: "rejected", details: { reason: "display name required" } });
        return { ok: false as const, code: "invalid_name", detail: "display name is required" };
      }
      if (!(SENDER_PROVIDER_KINDS as readonly string[]).includes(input.providerKind)) {
        log({ outcome: "rejected", details: { reason: "invalid provider kind" } });
        return { ok: false as const, code: "invalid_provider", detail: "provider must be resend, smtp or dry_run" };
      }
      const status = input.status ?? "warming";
      if (!(SENDER_INBOX_STATUSES as readonly string[]).includes(status) || status === "paused_bounce") {
        log({ outcome: "rejected", details: { reason: "invalid inbox status" } });
        return { ok: false as const, code: "invalid_status", detail: "new inboxes must start active, warming, or paused_manual" };
      }
      if (tx.select().from(senderInboxes).where(and(eq(senderInboxes.workspaceId, ws()), eq(senderInboxes.email, email))).get()) {
        log({ outcome: "duplicate", details: { reason: `inbox ${email} already exists` } });
        return { ok: false as const, code: "duplicate", detail: "this sender inbox is already registered" };
      }
      const now = nowUtc();
      const inbox = tx
        .insert(senderInboxes)
        .values({
          workspaceId: ws(),
          email,
          domain,
          displayName,
          providerKind: input.providerKind,
          status,
          warmupStartedAt: status === "warming" ? input.warmupStartedAt ?? now : input.warmupStartedAt ?? null,
          baseDailyCap: input.baseDailyCap ?? INBOX_WARMUP_DEFAULTS.baseDailyCap,
          rampStepPerDay: input.rampStepPerDay ?? INBOX_WARMUP_DEFAULTS.rampStepPerDay,
          maxDailyCap: input.maxDailyCap ?? INBOX_WARMUP_DEFAULTS.maxDailyCap,
          sendsTotal: 0,
          hardBouncesTotal: 0,
          lastSentAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      log({ outcome: "created", entityId: inbox.id, details: { reason: `registered sender ${inbox.email}`, status: inbox.status } });
      return { ok: true as const, inbox };
    });
  }

  function pauseSenderInbox(inboxId: number, ctx: Context): { ok: true; inbox: SenderInbox } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "send", "inbox.pause", (tx, log) => {
      const inbox = inboxById(tx, idSchema.parse(inboxId));
      if (!inbox) {
        log({ outcome: "rejected", details: { reason: "inbox not found", inboxId } });
        return { ok: false as const, code: "not_found", detail: "inbox not found" };
      }
      if (inbox.status === "paused_bounce" || inbox.status === "paused_manual") {
        log({ outcome: "held", details: { reason: `inbox already ${inbox.status}`, inboxId } });
        return { ok: false as const, code: "already_paused", detail: `inbox is already ${inbox.status}` };
      }
      const updated = tx.update(senderInboxes).set({ status: "paused_manual", updatedAt: nowUtc() }).where(eq(senderInboxes.id, inbox.id)).returning().get();
      log({ outcome: "updated", entityId: inbox.id, details: { reason: `paused inbox ${inbox.email}` } });
      return { ok: true as const, inbox: updated };
    });
  }

  function resumeSenderInbox(
    inboxId: number,
    input: { operatorName: string; reason: string; restoreStatus?: "active" | "warming" },
    ctx: Context,
  ): { ok: true; inbox: SenderInbox } | { ok: false; code: string; detail: string } {
    return mutate(ctx, "send", "inbox_resumed_by_human", (tx, log) => {
      const inbox = inboxById(tx, idSchema.parse(inboxId));
      if (!inbox) {
        log({ outcome: "rejected", details: { reason: "inbox not found", inboxId } });
        return { ok: false as const, code: "not_found", detail: "inbox not found" };
      }
      if (!isNamedApprover(input.operatorName)) {
        log({ outcome: "rejected", details: { reason: "named operator required", inboxId } });
        return { ok: false as const, code: "operator_required", detail: "enter the operator's name" };
      }
      const reason = input.reason.trim();
      if (reason.length < 3) {
        log({ outcome: "rejected", details: { reason: "resume reason required", inboxId } });
        return { ok: false as const, code: "reason_required", detail: "enter a resume reason" };
      }
      if (inbox.status !== "paused_bounce" && inbox.status !== "paused_manual") {
        log({ outcome: "held", details: { reason: `inbox is ${inbox.status}`, inboxId } });
        return { ok: false as const, code: "not_paused", detail: `inbox is ${inbox.status}` };
      }
      const next = input.restoreStatus ?? (inbox.warmupStartedAt && inbox.sendsTotal < inbox.maxDailyCap ? "warming" : "active");
      const now = nowUtc();
      const updated = tx.update(senderInboxes).set({ status: next, updatedAt: now }).where(eq(senderInboxes.id, inbox.id)).returning().get();
      const remainingPaused = tx
        .select({ n: count() })
        .from(senderInboxes)
        .where(and(eq(senderInboxes.workspaceId, ws()), eq(senderInboxes.status, "paused_bounce")))
        .get()?.n ?? 0;
      if (remainingPaused === 0) {
        const settings = tx.select().from(workspaceSendSettings).where(eq(workspaceSendSettings.workspaceId, ws())).get();
        if (settings?.bounceBreakerPaused) {
          tx.update(workspaceSendSettings).set({ bounceBreakerPaused: false, updatedAt: now }).where(eq(workspaceSendSettings.workspaceId, ws())).run();
          resumeBouncePausedSequences(tx, now);
        }
      }
      log({
        outcome: "updated",
        entityId: inbox.id,
        details: { reason: `inbox resumed by ${input.operatorName.trim()}: ${reason}`, operatorName: input.operatorName.trim(), resumeReason: reason, status: next },
      });
      return { ok: true as const, inbox: updated };
    });
  }

  function saveDomainHealthCheck(input: DomainHealthInput, ctx: Context): DomainHealthCheck {
    return mutate(ctx, "send", "dns.health", (tx, log) => {
      const row = tx
        .insert(domainHealthChecks)
        .values({
          workspaceId: ws(),
          domain: input.domain,
          spfStatus: input.spfStatus,
          spfRecord: input.spfRecord,
          dmarcStatus: input.dmarcStatus,
          dmarcPolicy: input.dmarcPolicy,
          dmarcRecord: input.dmarcRecord,
          dkimStatus: input.dkimStatus,
          dkimSelectorMatched: input.dkimSelectorMatched,
          overallStatus: input.overallStatus,
          score: input.score,
          recommendationsJson: input.recommendations,
          checkedAt: input.checkedAt,
        })
        .returning()
        .get();
      log({ outcome: "created", entityId: row.id, details: { reason: `DNS health ${row.overallStatus} for ${row.domain}`, score: row.score, overallStatus: row.overallStatus } });
      return row;
    });
  }

  function latestDomainHealth(domain: string): DomainHealthCheck | null {
    return (
      db
        .select()
        .from(domainHealthChecks)
        .where(and(eq(domainHealthChecks.workspaceId, ws()), eq(domainHealthChecks.domain, domain)))
        .orderBy(desc(domainHealthChecks.checkedAt), desc(domainHealthChecks.id))
        .get() ?? null
    );
  }

  function listDomainHealthChecks(): DomainHealthCheck[] {
    return db.select().from(domainHealthChecks).where(eq(domainHealthChecks.workspaceId, ws())).orderBy(desc(domainHealthChecks.id)).all();
  }

  function inboxSendsOn(inboxId: number, day: string): number {
    return (
      db
        .select({ n: count() })
        .from(sends)
        .where(and(eq(sends.workspaceId, ws()), eq(sends.senderInboxId, inboxId), sql`substr(${sends.sentAt}, 1, 10) = ${day}`, inArray(sends.status, ["sent", "dry_run_logged"])))
        .get()?.n ?? 0
    );
  }

  function setInboxCounters(inboxId: number, sendsTotal: number, hardBouncesTotal: number) {
    db.update(senderInboxes)
      .set({ sendsTotal, hardBouncesTotal, updatedAt: nowUtc() })
      .where(and(eq(senderInboxes.id, inboxId), eq(senderInboxes.workspaceId, ws())))
      .run();
  }

  return {
    getSenderInbox: (id: number) => inboxById(db, idSchema.parse(id)),
    listSenderInboxes,
    createSenderInbox,
    pauseSenderInbox,
    resumeSenderInbox,
    saveDomainHealthCheck,
    latestDomainHealth,
    listDomainHealthChecks,
    inboxSendsOn,
    workspaceBounceTotals: () => workspaceBounceTotals(db),
    setInboxCounters,
  };
}

export { BOUNCE_BREAKER };
