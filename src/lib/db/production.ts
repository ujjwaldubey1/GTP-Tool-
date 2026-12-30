import { and, count, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { Outcome, WebhookStatus } from "../domain/constants";
import { nowUtc } from "../domain/normalize";
import { getActiveWorkspaceId } from "../workspace/context";
import type { OutboundDeps } from "./outbound";
import type { Context } from "./repository";
import { accounts, drafts, events, inboundLeads, replies, runs, sends, webhookDeliveries, weeklyMetrics, type EventLogEntry, type Run, type WebhookDelivery, type WeeklyMetrics } from "./schema";

export type WeeklyMetricsInput = Omit<WeeklyMetrics, "id" | "computedAt" | "workspaceId">;

const DELIVERY_OUTCOME: Record<WebhookStatus, Outcome> = { processed: "completed", duplicate: "duplicate", rejected: "rejected", invalid_signature: "rejected" };

export function createProductionRepository({ db, mutate }: Pick<OutboundDeps, "db" | "mutate">) {
  const ws = () => getActiveWorkspaceId();

  function findWebhookDelivery(key: string): WebhookDelivery | null {
    return db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.workspaceId, ws()), eq(webhookDeliveries.deliveryKey, key))).get() ?? null;
  }

  function recordWebhookDelivery(
    input: { deliveryKey: string; status: WebhookStatus; itemsReceived?: number; signalsCreated?: number; signalsRejected?: number; reason: string; action?: string },
    ctx: Context,
  ): WebhookDelivery {
    const { reason, action, ...values } = input;
    return mutate(ctx, "webhook", action ?? "webhook.delivery", (tx, log) => {
      const row = tx.insert(webhookDeliveries).values({ ...values, workspaceId: ws(), provider: "exa_monitor", receivedAt: nowUtc() }).returning().get();
      log({ outcome: DELIVERY_OUTCOME[row.status], entityId: row.id, details: { reason, ...values } });
      return row;
    });
  }

  function listWebhookDeliveries(limit = 20): WebhookDelivery[] {
    return db.select().from(webhookDeliveries).where(eq(webhookDeliveries.workspaceId, ws())).orderBy(desc(webhookDeliveries.id)).limit(Math.min(limit, 200)).all();
  }

  function countInvalidDeliveriesToday(): number {
    const day = nowUtc().slice(0, 10);
    return db.select({ n: count() }).from(webhookDeliveries).where(and(eq(webhookDeliveries.workspaceId, ws()), eq(webhookDeliveries.status, "invalid_signature"), sql`substr(${webhookDeliveries.receivedAt}, 1, 10) = ${day}`)).get()?.n ?? 0;
  }

  /** Raw rows for one [start, end) UTC window. */
  function readWeekActivity(start: string, end: string) {
    const within = (col: Parameters<typeof gte>[0]) => and(gte(col, start), lt(col, end));
    const weekSends = db.select().from(sends).where(and(eq(sends.workspaceId, ws()), within(sends.sentAt), inArray(sends.status, ["sent", "dry_run_logged"]))).all();
    const sendIds = weekSends.map((s) => s.id);
    return {
      shortlisted: db.select().from(accounts).where(and(eq(accounts.workspaceId, ws()), eq(accounts.qualificationStatus, "shortlisted"), inArray(accounts.status, ["new", "qualified"]), within(accounts.qualifiedAt))).all(),
      drafts: db.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.workspaceId, ws()), ne(drafts.status, "dropped"), within(drafts.createdAt))).all().length,
      sends: weekSends.length,
      hardBounces: sendIds.length ? db.select({ id: replies.id }).from(replies).where(and(eq(replies.workspaceId, ws()), inArray(replies.sendId, sendIds), eq(replies.outcome, "hard_bounce"))).all().length : 0,
      replies: db.select({ outcome: replies.outcome }).from(replies).where(and(eq(replies.workspaceId, ws()), within(replies.receivedAt), ne(replies.outcome, "hard_bounce"))).all().map((r) => r.outcome),
      inbound: db.select({ ms: inboundLeads.enrichmentDurationMs }).from(inboundLeads).where(and(eq(inboundLeads.workspaceId, ws()), within(inboundLeads.receivedAt))).all().map((r) => r.ms),
    };
  }

  function upsertWeeklyMetrics(input: WeeklyMetricsInput, ctx: Context): WeeklyMetrics {
    return mutate(ctx, "metrics", "metrics.weekly", (tx, log) => {
      const existing = tx.select({ id: weeklyMetrics.id }).from(weeklyMetrics).where(and(eq(weeklyMetrics.workspaceId, ws()), eq(weeklyMetrics.weekStart, input.weekStart))).get();
      const values = { ...input, workspaceId: ws(), computedAt: nowUtc() };
      const row = tx.insert(weeklyMetrics).values(values).onConflictDoUpdate({ target: [weeklyMetrics.workspaceId, weeklyMetrics.weekStart], set: values }).returning().get();
      log({ outcome: existing ? "updated" : "created", entityId: row.id, details: { reason: `weekly metrics for ${row.weekStart}`, ...input } });
      return row;
    });
  }

  function listWeeklyMetrics(limit = 12): WeeklyMetrics[] {
    return db.select().from(weeklyMetrics).where(eq(weeklyMetrics.workspaceId, ws())).orderBy(desc(weeklyMetrics.weekStart)).limit(Math.min(limit, 104)).all();
  }

  function latestEvent(action: string): EventLogEntry | null {
    return db.select().from(events).where(and(eq(events.workspaceId, ws()), eq(events.action, action))).orderBy(desc(events.id)).limit(1).get() ?? null;
  }

  function listRunsSince(kind: Run["kind"], since: string): Run[] {
    return db.select().from(runs).where(and(eq(runs.workspaceId, ws()), eq(runs.kind, kind), gte(runs.startedAt, since))).orderBy(desc(runs.id)).all();
  }

  function pingDatabase(): boolean {
    return db.get<{ ok: number }>(sql`SELECT 1 AS ok`).ok === 1;
  }

  return {
    findWebhookDelivery,
    recordWebhookDelivery,
    listWebhookDeliveries,
    countInvalidDeliveriesToday,
    readWeekActivity,
    upsertWeeklyMetrics,
    listWeeklyMetrics,
    latestEvent,
    listRunsSince,
    pingDatabase,
  };
}
