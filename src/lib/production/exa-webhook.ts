import { createHash, randomUUID } from "node:crypto";
import { syncSuppressionFromBrain } from "../brain/loader";
import { getStore, type Account, type Repository } from "../db";
import { LIMITS, NO_LINK_NO_SIGNAL, PRODUCTION_LIMITS, type EvidenceKind, type WebhookStatus } from "../domain/constants";
import { domainAndParents, normalizeDate, normalizeDomain, normalizeUrl } from "../domain/normalize";
import { validateSignal } from "../providers/pipeline";
import { buildWhyNow, scoreSignal } from "../scoring/signals";
import { verifyExaSignature } from "./signature";
import { decryptSecret, isEncryptionConfigured } from "../security/crypto";
import { isWorkspaceSlug } from "../workspace/context";

type Obj = Record<string, unknown>;

export type WebhookOptions = { repo?: Repository; secret?: string; brainDir?: string; now?: Date; format?: string | null };

export type WebhookResult = {
  httpStatus: number;
  status: WebhookStatus;
  deliveryKey: string | null;
  itemsReceived: number;
  signalsCreated: number;
  signalsRejected: number;
  duplicates: number;
  suppressed: number;
};

const ACTOR = "exa-monitor";
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (...values: unknown[]): string => {
  for (const v of values) if (typeof v === "string" && v.trim()) return v.trim();
  return "";
};

function result(httpStatus: number, status: WebhookStatus, deliveryKey: string | null, counts: Partial<WebhookResult> = {}): WebhookResult {
  return { httpStatus, status, deliveryKey, itemsReceived: 0, signalsCreated: 0, signalsRejected: 0, duplicates: 0, suppressed: 0, ...counts };
}

/** Reads signal items from a direct payload or an Exa monitor.run.completed event. */
function extractItems(payload: Obj): { items: Obj[]; metadata: Obj } {
  const data = obj(payload.data);
  const metadata = { ...obj(payload.metadata), ...obj(data.metadata) };
  const output = obj(data.output);
  let content: unknown = output.content;
  if (typeof content === "string") {
    try {
      content = JSON.parse(content);
    } catch {
      content = null;
    }
  }
  const structured = [payload.signals, payload.items, data.signals, obj(content).signals, content].find(Array.isArray);
  if (structured) return { items: structured.map(obj), metadata };
  if (data.type === "url") return { items: [], metadata };
  return { items: Array.isArray(output.results) ? output.results.map(obj) : [], metadata };
}

function deliveryKeyFor(payload: Obj, rawBody: string): string {
  const id = str(payload.delivery_key, payload.delivery_id, payload.event_id, payload.id);
  return id ? `exa:${id.slice(0, 200)}` : `exa:body:${createHash("sha256").update(rawBody).digest("hex")}`;
}

function scrub(value: unknown, secret: string): unknown {
  return JSON.parse(JSON.stringify(value).split(secret).join("[redacted]"));
}

function workspaceWebhookSecret(repo: Repository, workspaceId: string): string | null {
  if (!isEncryptionConfigured()) return null;
  const row = repo.getWorkspaceSecretRow(workspaceId, "EXA_MONITOR_WEBHOOK_SECRET");
  if (!row) return null;
  try {
    return decryptSecret(row.encryptedValue).trim() || null;
  } catch {
    return null;
  }
}

function payloadWorkspaceId(rawBody: string): string | null {
  try {
    const payload = obj(JSON.parse(rawBody));
    const metadata = { ...obj(payload.metadata), ...obj(obj(payload.data).metadata) };
    const value = str(payload.workspace_id, payload.workspace, metadata.workspace_id, metadata.workspace);
    return isWorkspaceSlug(value) ? value : null;
  } catch {
    return null;
  }
}

export function processExaMonitorWebhook(rawBody: string, signatureHeader: string | null | undefined, options: WebhookOptions = {}): WebhookResult {
  const repo = options.repo ?? getStore().repo;
  const workspaceHint = payloadWorkspaceId(rawBody);
  const secret = (options.secret ?? workspaceWebhookSecret(repo, workspaceHint ?? "") ?? process.env.EXA_MONITOR_WEBHOOK_SECRET ?? "").trim();
  const now = options.now ?? new Date();
  const base = { actor: ACTOR };

  // 1. signature
  if (!verifyExaSignature(rawBody, signatureHeader, secret, now) && !verifyExaSignature(rawBody, signatureHeader, process.env.EXA_MONITOR_WEBHOOK_SECRET, now)) {
    const reason = !secret ? "EXA_MONITOR_WEBHOOK_SECRET is not configured" : !signatureHeader?.trim() ? "Exa-Signature header is missing" : "Exa-Signature did not verify";
    if (repo.countInvalidDeliveriesToday() < PRODUCTION_LIMITS.invalidDeliveriesPerDay) {
      repo.recordWebhookDelivery({ deliveryKey: `invalid:${randomUUID()}`, status: "invalid_signature", reason, action: "webhook_signature_invalid" }, base);
    } else {
      repo.recordDecision({ entityType: "webhook", action: "webhook_signature_invalid", outcome: "rejected", reason }, base);
    }
    return result(401, "invalid_signature", null);
  }

  let payload: Obj;
  try {
    payload = obj(JSON.parse(rawBody));
  } catch {
    payload = {};
  }
  const key = deliveryKeyFor(payload, rawBody);

  // 2. delivery dedupe
  const seen = repo.findWebhookDelivery(key);
  if (seen) {
    repo.recordWebhookDelivery({ deliveryKey: `${key}#duplicate:${randomUUID()}`, status: "duplicate", reason: `delivery ${key} was already received`, action: "webhook_duplicate" }, base);
    return result(200, "duplicate", key);
  }

  const reject = (httpStatus: number, reason: string) => {
    repo.recordWebhookDelivery({ deliveryKey: key, status: "rejected", reason }, base);
    return result(httpStatus, "rejected", key);
  };
  if (options.format && options.format !== "monitor-event.v1") return reject(400, "unsupported Exa-Webhook-Format");
  if (Object.keys(payload).length === 0) return reject(400, "payload is not a JSON object");

  const type = payload.object === "event" || str(payload.type).startsWith("monitor.") ? str(payload.type) : "";
  const data = obj(payload.data);
  if ((type && type !== "monitor.run.completed") || (type && (str(data.status) !== "completed" || !data.output))) {
    repo.recordWebhookDelivery({ deliveryKey: key, status: "processed", reason: `ignored ${type.slice(0, 60)} event` }, base);
    return result(200, "processed", key);
  }

  const { items: all, metadata } = extractItems(payload);
  if (all.length === 0) return reject(200, "delivery contained no signal items");

  // 3. suppression is synced before any item is read
  try {
    syncSuppressionFromBrain({ repo, actor: ACTOR, dir: options.brainDir });
  } catch {
    return result(503, "rejected", key);
  }

  const run = repo.startRun("webhook", base, { target: key, items: all.length });
  const ctx = { actor: ACTOR, runId: run.id };
  const counts = { itemsReceived: all.length, signalsCreated: 0, signalsRejected: 0, duplicates: 0, suppressed: 0 };

  try {
    const rawLog = repo.recordRawLog(
      { provider: "exa_monitor", endpoint: "POST /api/webhooks/exa-monitor", operation: "monitor_webhook", queryOrDomain: key, requestSummary: { type: type || "direct", items: all.length }, response: scrub(payload, secret), httpStatus: 200 },
      ctx,
    );

    const items = all.slice(0, PRODUCTION_LIMITS.webhookMaxItems);
    if (all.length > items.length) {
      counts.signalsRejected += all.length - items.length;
      repo.recordDecision({ entityType: "webhook", action: "cap_reached", outcome: "held", reason: `webhook item cap of ${items.length} reached`, details: { returned: all.length } }, ctx);
    }

    const drop = (reason: string, details: Obj) => {
      counts.signalsRejected++;
      repo.recordRejection("signal", "webhook.signal", reason, ctx, { rawLogId: rawLog.id, ...details });
    };

    for (const item of items) {
      const sourceUrl = str(item.source_url, item.sourceUrl, item.url) || null;
      const signalDate = str(item.signal_date, item.signalDate, item.publishedDate, item.date) || null;
      const declared = str(item.domain, item.website, item.company_domain, item.companyDomain, metadata.domain, metadata.website);
      const host = normalizeDomain(normalizeUrl(sourceUrl));
      const matched = !declared && host ? domainAndParents(host).map((d) => repo.getAccountByDomain(d)).find(Boolean) : null;
      const domain = declared ? normalizeDomain(declared) : (matched?.domain ?? (host && repo.isDomainSuppressed(host) ? host : null));

      if (domain && repo.isDomainSuppressed(domain)) {
        counts.suppressed++;
        counts.signalsRejected++;
        repo.recordDecision({ entityType: "signal", action: "webhook.signal", outcome: "suppressed", reason: `${domain} is suppressed`, details: { domain, rawLogId: rawLog.id } }, ctx);
        continue;
      }

      // 4. no link, no signal
      if (!normalizeUrl(sourceUrl) || !normalizeDate(signalDate, now)) {
        drop(NO_LINK_NO_SIGNAL, { domain, sourceUrl, signalDate });
        continue;
      }
      const checked = validateSignal(
        {
          signalType: str(item.signal_type, item.signalType, metadata.signal_type),
          description: str(item.description, item.summary, item.title),
          sourceUrl,
          signalDate,
          evidenceKind: (str(item.evidence_kind, item.evidenceKind, metadata.evidence_kind) || "inferred") as EvidenceKind,
        },
        now,
      );
      if (!checked.ok) {
        drop(checked.reason, { domain, sourceUrl });
        continue;
      }
      const s = checked.value;
      if (!domain) {
        drop("no company domain for this signal", { sourceUrl: s.sourceUrl });
        continue;
      }

      let account: Account | null = repo.getAccountByDomain(domain);
      if (!account) {
        const name = str(item.company_name, item.companyName, item.company, item.name, metadata.company_name);
        if (!name) {
          drop(`${domain} is not a known account and no company name was given`, { domain, sourceUrl: s.sourceUrl });
          continue;
        }
        const created = repo.createAccount(
          { name: name.slice(0, LIMITS.nameMax), website: domain, segment: str(item.segment, metadata.segment).toLowerCase().slice(0, LIMITS.segmentMax) || null, sourceUrl: s.sourceUrl, sourceDate: s.signalDate, rawLogId: rawLog.id },
          ctx,
          { provider: "exa_monitor", rawLogId: rawLog.id },
        );
        account = created.record;
        if (!account) {
          drop(created.reason, { domain });
          continue;
        }
      }
      if (account.status === "held" || account.status === "disqualified") {
        drop(`account is ${account.status}`, { domain, sourceUrl: s.sourceUrl });
        continue;
      }

      const existing = repo.listSignals(account.id);
      if (existing.some((x) => x.sourceUrl === s.sourceUrl && x.signalType === s.signalType)) {
        counts.duplicates++;
        repo.recordDecision({ entityType: "signal", action: "webhook.signal", outcome: "duplicate", reason: "signal already recorded", details: { domain, sourceUrl: s.sourceUrl, signalType: s.signalType } }, ctx);
        continue;
      }

      // 5. scoring
      const score = scoreSignal({ accountDomain: account.domain, icpFitScore: account.icpFitScore, signalType: s.signalType, signalDate: s.signalDate, sourceUrl: s.sourceUrl, evidenceKind: s.evidenceKind, otherSignalCount: existing.length, now });
      const saved = repo.createSignal({ accountId: account.id, ...s, rawLogId: rawLog.id, score: { ...score, whyNow: buildWhyNow(s) } }, ctx);
      if (saved.outcome === "created") counts.signalsCreated++;
      else if (saved.outcome === "duplicate") counts.duplicates++;
      else counts.signalsRejected++;
    }

    repo.recordWebhookDelivery(
      { deliveryKey: key, status: "processed", itemsReceived: counts.itemsReceived, signalsCreated: counts.signalsCreated, signalsRejected: counts.signalsRejected, reason: `${counts.signalsCreated} created, ${counts.signalsRejected} rejected, ${counts.duplicates} duplicate` },
      ctx,
    );
    repo.finishRun({ id: run.id, status: "completed", createdCount: counts.signalsCreated, duplicateCount: counts.duplicates, rejectedCount: counts.signalsRejected - counts.suppressed, suppressedCount: counts.suppressed }, ctx);
    return result(200, "processed", key, counts);
  } catch (error) {
    repo.logFailure(ctx, "webhook", "webhook.process", error);
    repo.finishRun({ id: run.id, status: "failed", createdCount: counts.signalsCreated, duplicateCount: counts.duplicates, rejectedCount: 0, suppressedCount: counts.suppressed }, ctx);
    throw error;
  }
}
