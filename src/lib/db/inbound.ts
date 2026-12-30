import { and, count, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { INBOUND_LIMITS, type InboundEnrichmentStatus, type InboundRoute, type NotificationStatus } from "../domain/constants";
import { domainAndParents, emailDomain, normalizeDomain, normalizeEmail, nowUtc } from "../domain/normalize";
import { idSchema } from "../domain/validation";
import { getActiveWorkspaceId } from "../workspace/context";
import type { Db, Tx } from "./client";
import type { OutboundDeps } from "./outbound";
import type { Context } from "./repository";
import { events, inboundLeads, suppression, type InboundLead, type Suppression } from "./schema";

type Reader = Db | Tx;

export type InboundEnrichmentUpdate = {
  id: number;
  enrichmentStatus: Exclude<InboundEnrichmentStatus, "pending">;
  enrichmentDurationMs: number | null;
  accountId: number | null;
  rawEnrichment: unknown;
  reason: string;
};

export type InboundRouteUpdate = {
  id: number;
  route: InboundRoute;
  owner: string;
  fallbackReason: string | null;
  briefText: string;
  enrichmentStatus?: Exclude<InboundEnrichmentStatus, "pending">;
};

export function createInboundRepository({ db, mutate, writeEvent }: Pick<OutboundDeps, "db" | "mutate" | "writeEvent">) {
  const ws = () => getActiveWorkspaceId();
  const byId = (t: Reader, id: number) => t.select().from(inboundLeads).where(and(eq(inboundLeads.id, idSchema.parse(id)), eq(inboundLeads.workspaceId, ws()))).get() ?? null;

  function suppressionFor(t: Reader, email: string): Suppression | null {
    const byEmail = t.select().from(suppression).where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, "email"), eq(suppression.value, email))).get();
    if (byEmail) return byEmail;
    const host = emailDomain(email);
    const domains = [...new Set([...domainAndParents(host), ...domainAndParents(normalizeDomain(host) ?? host)])];
    return t.select().from(suppression).where(and(eq(suppression.workspaceId, ws()), eq(suppression.type, "domain"), inArray(suppression.value, domains))).get() ?? null;
  }

  /** Saves the lead before any external call. A repeat inside the window returns the earlier lead. */
  function captureInboundLead(input: { email: string; at?: string }, ctx: Context): { lead: InboundLead; duplicate: boolean } {
    const email = normalizeEmail(input.email);
    const domain = email ? normalizeDomain(emailDomain(email)) : null;
    if (!email || !domain) throw new Error("invalid inbound email");
    const at = input.at ?? nowUtc();
    const since = new Date(Date.parse(at) - INBOUND_LIMITS.dedupeWindowMs).toISOString();
    return mutate(ctx, "inbound", "inbound.received", (tx, log) => {
      const existing = tx
        .select()
        .from(inboundLeads)
        .where(and(eq(inboundLeads.workspaceId, ws()), eq(inboundLeads.email, email), gte(inboundLeads.receivedAt, since)))
        .orderBy(desc(inboundLeads.id))
        .get();
      if (existing) {
        const details = { reason: `${email} was already received at ${existing.receivedAt}`, email, windowMs: INBOUND_LIMITS.dedupeWindowMs };
        writeEvent(tx, ctx, { entityType: "inbound", entityId: existing.id, action: "duplicate_inbound", outcome: "duplicate", details });
        log({ outcome: "duplicate", entityId: existing.id, details });
        return { lead: existing, duplicate: true };
      }
      const lead = tx.insert(inboundLeads).values({ workspaceId: ws(), email, domain, receivedAt: at }).returning().get();
      log({ outcome: "created", entityId: lead.id, details: { reason: `received inbound request from ${email}`, email, domain } });
      return { lead, duplicate: false };
    });
  }

  function findInboundSuppression(email: string): Suppression | null {
    const key = normalizeEmail(email);
    return key ? suppressionFor(db, key) : null;
  }

  function flagInboundSuppression(id: number, reason: string, ctx: Context): InboundLead {
    return mutate(ctx, "inbound", "inbound.suppressed", (tx, log) => {
      const lead = tx.update(inboundLeads).set({ suppressionFlag: true }).where(and(eq(inboundLeads.id, idSchema.parse(id)), eq(inboundLeads.workspaceId, ws()))).returning().get();
      if (!lead) throw new Error("inbound lead not found");
      log({ outcome: "suppressed", entityId: lead.id, details: { reason, email: lead.email, domain: lead.domain } });
      return lead;
    });
  }

  /** Reserves one live lookup slot for the UTC day. */
  function reserveInboundLookup(id: number, limit: number, ctx: Context, at = nowUtc()): boolean {
    const day = at.slice(0, 10);
    const used = (t: Reader) =>
      t.select({ n: count() }).from(events).where(and(eq(events.workspaceId, ws()), eq(events.action, "inbound.lookup"), eq(events.outcome, "started"), sql`substr(${events.timestamp}, 1, 10) = ${day}`)).get()?.n ?? 0;
    const cap = Math.min(Math.max(1, Math.floor(limit)), INBOUND_LIMITS.maxLookupsPerDay);
    return mutate(ctx, "inbound", "inbound.lookup", (tx, log) => {
      const n = used(tx);
      if (n >= cap) {
        const details = { reason: `daily inbound lookup cap of ${cap} reached`, cap: "MAX_INBOUND_LOOKUPS_PER_DAY", limit: cap };
        writeEvent(tx, ctx, { entityType: "inbound", entityId: id, action: "cap_reached", outcome: "held", details });
        log({ outcome: "held", entityId: id, details });
        return false;
      }
      log({ outcome: "started", entityId: id, details: { reason: `inbound lookup ${n + 1} of ${cap} today`, limit: cap } });
      return true;
    });
  }

  function recordInboundEnrichment(input: InboundEnrichmentUpdate, ctx: Context): InboundLead {
    return mutate(ctx, "inbound", "inbound.enrichment", (tx, log) => {
      const lead = tx
        .update(inboundLeads)
        .set({
          status: "enriched",
          enrichmentStatus: input.enrichmentStatus,
          enrichmentDurationMs: input.enrichmentDurationMs,
          accountId: input.accountId,
          rawEnrichment: input.rawEnrichment ?? null,
        })
        .where(and(eq(inboundLeads.id, idSchema.parse(input.id)), eq(inboundLeads.workspaceId, ws()), eq(inboundLeads.status, "received")))
        .returning()
        .get();
      if (!lead) throw new Error("inbound lead is not awaiting enrichment");
      const failed = input.enrichmentStatus === "failed" || input.enrichmentStatus === "timeout";
      const skipped = input.enrichmentStatus.startsWith("skipped");
      log({
        outcome: failed ? "failed" : skipped ? "held" : "completed",
        entityId: lead.id,
        details: { reason: input.reason, enrichmentStatus: lead.enrichmentStatus, enrichmentDurationMs: lead.enrichmentDurationMs, accountId: lead.accountId },
      });
      return lead;
    });
  }

  function routeInboundRecord(input: InboundRouteUpdate, ctx: Context): InboundLead {
    return mutate(ctx, "inbound", "inbound.routed", (tx, log) => {
      const current = byId(tx, input.id);
      if (!current || (current.status !== "received" && current.status !== "enriched")) throw new Error("inbound lead is not awaiting routing");
      const fallback = input.route === "fallback_human";
      const enrichmentStatus = input.enrichmentStatus ?? (current.enrichmentStatus === "pending" ? "failed" : current.enrichmentStatus);
      const lead = tx
        .update(inboundLeads)
        .set({
          status: fallback ? "fallback_human" : "routed",
          enrichmentStatus,
          routeBucket: input.route,
          assignedOwner: input.owner,
          fallbackReason: fallback ? input.fallbackReason : null,
          briefText: input.briefText,
          completedAt: nowUtc(),
        })
        .where(and(eq(inboundLeads.id, current.id), eq(inboundLeads.workspaceId, ws())))
        .returning()
        .get();
      log({
        outcome: fallback ? "held" : "completed",
        entityId: lead.id,
        details: { reason: fallback ? `fallback to ${input.owner}: ${input.fallbackReason}` : `routed to ${input.owner} (${input.route})`, route: input.route, owner: input.owner },
      });
      return lead;
    });
  }

  function recordInboundNotification(
    input: { id: number; status: NotificationStatus; provider: string; error: string | null; payload: string },
    ctx: Context,
  ): InboundLead {
    return mutate(ctx, "inbound", "inbound.notification", (tx, log) => {
      const lead = tx
        .update(inboundLeads)
        .set({ notificationStatus: input.status, notificationError: input.error })
        .where(and(eq(inboundLeads.id, idSchema.parse(input.id)), eq(inboundLeads.workspaceId, ws()), isNull(inboundLeads.notificationStatus), inArray(inboundLeads.status, ["routed", "fallback_human"])))
        .returning()
        .get();
      if (!lead) throw new Error("inbound lead is not awaiting notification");
      log({
        outcome: input.status === "failed" ? "failed" : "completed",
        entityId: lead.id,
        details: {
          reason: input.status === "failed" ? `${input.provider} failed: ${input.error}` : input.status === "dry_run" ? "dry-run Slack brief logged" : `${input.provider} delivered`,
          provider: input.provider,
          status: input.status,
          payload: input.payload.split("\n"),
        },
      });
      return lead;
    });
  }

  function getInboundLead(id: number): InboundLead | null {
    return byId(db, id);
  }

  function listInboundLeads(limit = 200): InboundLead[] {
    return db.select().from(inboundLeads).where(eq(inboundLeads.workspaceId, ws())).orderBy(desc(inboundLeads.id)).limit(Math.min(limit, 1000)).all();
  }

  function getInboundMetrics() {
    const rows = db
      .select({ status: inboundLeads.status, ms: inboundLeads.enrichmentDurationMs, notification: inboundLeads.notificationStatus })
      .from(inboundLeads)
      .where(eq(inboundLeads.workspaceId, ws()))
      .all();
    const latencies = rows.map((r) => r.ms).filter((ms): ms is number => ms !== null).sort((a, b) => a - b);
    const mid = Math.floor(latencies.length / 2);
    const median = latencies.length === 0 ? null : latencies.length % 2 ? latencies[mid] : Math.round((latencies[mid - 1] + latencies[mid]) / 2);
    return {
      total: rows.length,
      medianLatencyMs: median,
      fallbacks: rows.filter((r) => r.status === "fallback_human").length,
      briefsLogged: rows.filter((r) => r.notification === "dry_run" || r.notification === "sent").length,
    };
  }

  function listStaleInboundLeads(before: string): InboundLead[] {
    return db.select().from(inboundLeads).where(and(eq(inboundLeads.workspaceId, ws()), inArray(inboundLeads.status, ["received", "enriched"]), lt(inboundLeads.receivedAt, before))).all();
  }

  return {
    captureInboundLead,
    findInboundSuppression,
    flagInboundSuppression,
    reserveInboundLookup,
    recordInboundEnrichment,
    routeInboundRecord,
    recordInboundNotification,
    getInboundLead,
    listInboundLeads,
    getInboundMetrics,
    listStaleInboundLeads,
  };
}
