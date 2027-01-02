import { z } from "zod";
import { loadBrain, type Brain } from "../brain/loader";
import { getStore, isTestDataset, type Account, type Context, type InboundLead, type Repository } from "../db";
import { INBOUND_LIMITS, LIMITS, type InboundEnrichmentStatus } from "../domain/constants";
import { domainAndParents, emailDomain, normalizeDate, normalizeDomain, normalizeEmail, normalizeUrl } from "../domain/normalize";
import { selectTopSignal } from "../drafting/brief";
import { validateSignal } from "../providers/pipeline";
import { buildWhyNow, scoreSignal } from "../scoring/signals";
import { formatFiveLineBrief } from "./brief";
import { DryRunInboundProvider, getInboundProvider } from "./enrichment";
import { DryRunSlackNotifier, formatSlackPayload, getInboundNotifier } from "./notifier";
import { fallbackDecision, isPersonalEmailDomain, loadInboundConfig, routeInboundLead } from "./routing";
import type { InboundConfig, InboundEnrichment, InboundEnrichmentProvider, InboundLookupResult, InboundNotifierProvider, NotificationResult, RoutingDecision } from "./types";

export const inboundEmailSchema = z
  .string({ error: "email is required" })
  .trim()
  .toLowerCase()
  .transform((value, ctx) => {
    const email = normalizeEmail(value);
    if (!email || !normalizeDomain(emailDomain(email))) {
      ctx.addIssue({ code: "custom", message: "enter a valid work email" });
      return z.NEVER;
    }
    return email;
  });

export const inboundRequestSchema = z.object({ email: inboundEmailSchema });

export class InboundValidationError extends Error {}

export type InboundOptions = {
  repo?: Repository;
  actor?: string;
  provider?: InboundEnrichmentProvider;
  notifier?: InboundNotifierProvider;
  config?: Partial<InboundConfig>;
  brainDir?: string;
  dryRun?: boolean;
  now?: Date;
};

export type InboundResult = { lead: InboundLead; duplicate: boolean };

type Deps = {
  repo: Repository;
  ctx: Context;
  provider: InboundEnrichmentProvider;
  notifier: InboundNotifierProvider;
  config: InboundConfig;
  brainDir?: string;
  injected: boolean;
  now: () => Date;
};

function resolve(options: InboundOptions): Deps {
  const store = options.repo ? null : getStore();
  const dryRun = options.dryRun || (store !== null && isTestDataset(store.path));
  const config = { ...loadInboundConfig(), ...options.config };
  config.timeoutMs = Math.min(Math.max(1, config.timeoutMs), INBOUND_LIMITS.maxTimeoutMs);
  return {
    repo: options.repo ?? store!.repo,
    ctx: { actor: options.actor ?? "inbound" },
    provider: options.provider ?? (dryRun ? new DryRunInboundProvider() : getInboundProvider(config.timeoutMs)),
    notifier: options.notifier ?? (dryRun ? new DryRunSlackNotifier() : getInboundNotifier()),
    config,
    brainDir: options.brainDir,
    injected: options.provider !== undefined,
    now: () => options.now ?? new Date(),
  };
}

function message(error: unknown): string {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  let text = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message.split("\nparams:")[0]) : String(error);
  for (const secret of [process.env.EXA_API_KEY, process.env.HUNTER_API_KEY, process.env.SLACK_INBOUND_WEBHOOK_URL]) {
    if (secret && secret.trim().length >= 4) text = text.split(secret.trim()).join("[redacted]");
  }
  return (typeof status === "number" ? `HTTP ${status}: ${text}` : text).slice(0, 300);
}

function scrub(value: unknown): unknown {
  let json = JSON.stringify(value ?? null);
  for (const secret of [process.env.EXA_API_KEY, process.env.HUNTER_API_KEY, process.env.ZEROBOUNCE_API_KEY]) {
    const key = secret?.trim();
    if (key && key.length >= 4) json = json.split(key).join("[redacted]").split(encodeURIComponent(key)).join("[redacted]");
  }
  json = json.replace(/([?&](?:api_key|api)=)[^&"]*/gi, "$1[redacted]");
  return JSON.parse(json);
}

class TimeoutFailure extends Error {
  name = "TimeoutError";
}

async function withTimeout<T>(work: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutFailure(`no response within ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(work), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function isTimeout(error: unknown): boolean {
  const name = error instanceof Error ? error.name : "";
  const text = error instanceof Error ? error.message : String(error);
  return name === "TimeoutError" || name === "AbortError" || /time[d\s-]?out/i.test(text);
}

/** Validates and saves the lead. Makes no external calls. */
export function captureInbound(email: unknown, options: InboundOptions = {}): InboundResult {
  const parsed = inboundEmailSchema.safeParse(email);
  if (!parsed.success) throw new InboundValidationError(parsed.error.issues[0]?.message ?? "invalid email");
  const repo = options.repo ?? getStore().repo;
  return repo.captureInboundLead({ email: parsed.data, at: (options.now ?? new Date()).toISOString() }, { actor: options.actor ?? "inbound" });
}

function suppressionReason(repo: Repository, lead: InboundLead, brain: Brain | null): string | null {
  const hit = repo.findInboundSuppression(lead.email);
  if (hit) return `suppressed ${hit.type} ${hit.value}: ${hit.reason}`;
  const domains = domainAndParents(lead.domain);
  const entry = brain?.suppression.entries.find((e) => (e.type === "email" ? e.value === lead.email : domains.includes(e.value)));
  return entry ? `suppressed ${entry.type} ${entry.value}: ${entry.reason}` : null;
}

/** Keeps only facts that carry evidence. */
function cleanEnrichment(value: InboundEnrichment | null, domain: string, now: Date): InboundEnrichment | null {
  if (!value) return null;
  const companyName = value.companyName?.trim().slice(0, LIMITS.nameMax);
  const sourceUrl = normalizeUrl(value.sourceUrl);
  if (!companyName || !sourceUrl || normalizeDomain(value.domain) !== domain) return null;
  const signal = value.signal ? validateSignal(value.signal, now) : null;
  const fit = value.fitScore;
  return {
    companyName,
    domain,
    segment: value.segment?.trim().toLowerCase().slice(0, LIMITS.segmentMax) || null,
    sourceUrl,
    sourceDate: normalizeDate(value.sourceDate, now),
    fitScore: typeof fit === "number" && fit >= 0 && fit <= 100 ? Math.round(fit) : null,
    fitSummary: value.fitSummary?.trim().slice(0, LIMITS.descriptionMax) || null,
    stack: [...new Set((value.stack ?? []).map((s) => s.trim()).filter((s) => s && s.length <= 40))].slice(0, 8),
    signal: signal?.ok ? signal.value : null,
    contact: value.contact?.name?.trim() ? { name: value.contact.name.trim(), role: value.contact.role?.trim() || null } : null,
  };
}

/** Creates the account or fills its blank fields. Stored values are kept. */
function upsertAccount(repo: Repository, e: InboundEnrichment, rawLogId: number, ctx: Context, now: Date): Account | null {
  let account = repo.getAccountByDomain(e.domain);
  if (!account) {
    account = repo.createAccount(
      { name: e.companyName, website: e.domain, segment: e.segment, sourceUrl: e.sourceUrl, sourceDate: e.sourceDate ?? "", icpFitScore: e.fitScore, icpFitReasoning: e.fitSummary, rawLogId },
      ctx,
      { source: "inbound", rawLogId },
    ).record;
  } else if (!account.segment && e.segment) {
    account = repo.updateAccount({ id: account.id, segment: e.segment }, ctx).record ?? account;
  }
  if (account && e.signal && account.status !== "held" && account.status !== "disqualified") {
    const checked = validateSignal(e.signal, now);
    if (checked.ok) {
      const s = checked.value;
      const others = repo.listSignals(account.id).filter((x) => x.signalType !== s.signalType || x.sourceUrl !== s.sourceUrl).length;
      const score = scoreSignal({ accountDomain: account.domain, icpFitScore: account.icpFitScore, signalType: s.signalType, signalDate: s.signalDate, sourceUrl: s.sourceUrl, evidenceKind: s.evidenceKind, otherSignalCount: others, now });
      repo.createSignal({ accountId: account.id, ...s, rawLogId, score: { ...score, whyNow: buildWhyNow(s) } }, ctx);
    }
  }
  return account;
}

/** Adds facts already stored locally for this company and person. */
function withStoredFacts(repo: Repository, lead: InboundLead, e: InboundEnrichment, account: Account | null, brain: Brain | null, now: Date): InboundEnrichment {
  if (!account) return e;
  const person = repo.listPeople(account.id).find((p) => p.email === lead.email);
  const stored = !e.signal && brain ? selectTopSignal(account, repo.listSignals(account.id), brain, now) : null;
  return {
    ...e,
    segment: account.segment ?? e.segment,
    fitScore: account.qualificationScore ?? e.fitScore,
    contact: e.contact ?? (person ? { name: person.name, role: person.title } : null),
    signal: e.signal ?? (stored ? { signalType: stored.signalType, description: stored.description, sourceUrl: stored.sourceUrl, signalDate: stored.signalDate, evidenceKind: stored.evidenceKind ?? "inferred" } : null),
  };
}

type Lookup = { status: Exclude<InboundEnrichmentStatus, "pending">; enrichment: InboundEnrichment | null; durationMs: number | null; raw: unknown; account: Account | null; failure: string | null };

async function lookup(deps: Deps, lead: InboundLead, ctx: Context & { runId: number }): Promise<Lookup> {
  const { repo, config } = deps;
  // Reserved .example domains have no public web presence, so they never spend a live lookup.
  const provider = !deps.injected && deps.provider.mode === "live" && lead.domain.endsWith(".example") ? new DryRunInboundProvider() : deps.provider;
  const live = provider.mode === "live";
  const base = { provider: provider.name, endpoint: provider.endpoint, operation: "inbound_lookup" as const, queryOrDomain: lead.domain, requestSummary: { domain: lead.domain, timeoutMs: config.timeoutMs } };

  if (live && !repo.reserveInboundLookup(lead.id, config.lookupsPerDay, ctx)) {
    return { status: "failed", enrichment: null, durationMs: null, raw: null, account: null, failure: "daily lookup cap reached" };
  }

  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let result: InboundLookupResult;
  try {
    result = await withTimeout(() => provider.lookup(lead.domain), config.timeoutMs);
  } catch (error) {
    const durationMs = elapsed();
    const failure = message(error);
    const status = (error as { statusCode?: unknown } | null)?.statusCode;
    const raw = { error: failure };
    if (live) repo.recordRawLog({ ...base, response: raw, httpStatus: typeof status === "number" && status >= 100 && status <= 599 ? status : null }, ctx);
    return { status: isTimeout(error) ? "timeout" : "failed", enrichment: null, durationMs, raw, account: null, failure };
  }
  const durationMs = elapsed();
  const raw = scrub(result.raw);
  const rawLogId = live ? repo.recordRawLog({ ...base, response: raw, httpStatus: 200 }, ctx).id : null;
  const now = deps.now();
  const enrichment = cleanEnrichment(result.enrichment, lead.domain, now);
  if (!enrichment) {
    const failure = result.parseError ? `unreadable response: ${result.parseError.slice(0, 200)}` : live ? "no matching company with evidence" : "dry-run mode has no fixture for this domain";
    return { status: "failed", enrichment: null, durationMs, raw, account: null, failure };
  }
  const account = rawLogId !== null ? upsertAccount(repo, enrichment, rawLogId, ctx, now) : repo.getAccountByDomain(lead.domain);
  return { status: live ? "success" : "dry_run", enrichment, durationMs, raw, account, failure: null };
}

async function finishLead(deps: Deps, lead: InboundLead, enrichment: InboundEnrichment | null, routing: RoutingDecision, brain: Brain | null, ctx: Context): Promise<InboundLead> {
  const brief = formatFiveLineBrief(lead, enrichment, { ...routing, calComUrl: deps.config.calComUrl, neverPitch: brain ? [...brain.proof.coming_soon, ...brain.voice.never_pitch] : [] });
  const routed = deps.repo.routeInboundRecord({ id: lead.id, route: routing.route, owner: routing.owner, fallbackReason: routing.fallbackReason, briefText: brief.text }, ctx);

  const notification = { leadId: routed.id, owner: routing.owner, route: routing.route, brief: brief.text };
  let result: NotificationResult;
  try {
    result = await withTimeout(() => deps.notifier.notify(notification), 10_000);
  } catch (error) {
    result = { status: "failed", error: message(error) || "notification failed", payload: formatSlackPayload(notification) };
  }
  return deps.repo.recordInboundNotification(
    { id: routed.id, status: result.status, provider: deps.notifier.name, error: result.status === "failed" ? result.error || "notification failed" : null, payload: result.payload },
    ctx,
  );
}

const inFlight = new Set<string>();
const repoIds = new WeakMap<Repository, number>();
let nextRepoId = 0;

/** Enriches, routes and notifies a saved lead. Never throws for lookup or notification failures. */
export async function processInboundLead(id: number, options: InboundOptions = {}): Promise<InboundLead> {
  const repo = options.repo ?? getStore().repo;
  if (!repoIds.has(repo)) repoIds.set(repo, ++nextRepoId);
  const key = `${repoIds.get(repo)}:${id}`;
  const initial = repo.getInboundLead(id);
  if (!initial) throw new Error("inbound lead not found");
  if (initial.status !== "received" || inFlight.has(key)) return initial;
  inFlight.add(key);

  let deps: Deps | null = null;
  let brain: Brain | null = null;
  let runId: number | null = null;
  const actor = options.actor ?? "inbound";
  try {
    deps = resolve(options);
    const run = repo.startRun("inbound", deps.ctx, { target: initial.domain, leadId: id, provider: deps.provider.name, notifier: deps.notifier.name });
    runId = run.id;
    const ctx = { actor, runId: run.id };
    try {
      brain = loadBrain({ dir: deps.brainDir });
    } catch (error) {
      repo.logFailure(ctx, "brain", "inbound.brain", error);
    }

    let lead = initial;
    let suppressed = suppressionReason(repo, lead, brain);
    if (suppressed) lead = repo.flagInboundSuppression(id, suppressed, ctx);

    const skipped = (status: Lookup["status"], failure: string): Lookup => ({ status, enrichment: null, durationMs: null, raw: null, account: null, failure });
    let found: Lookup;
    if (suppressed) found = skipped("skipped_suppressed", suppressed);
    else if (isPersonalEmailDomain(lead.domain)) found = skipped("skipped_personal_email", `personal email domain ${lead.domain}`);
    else if (!brain) found = skipped("failed", "gtm-brain could not be loaded");
    else found = await lookup(deps, lead, ctx);

    lead = repo.recordInboundEnrichment(
      {
        id,
        enrichmentStatus: found.status,
        enrichmentDurationMs: found.durationMs,
        accountId: found.account?.id ?? null,
        rawEnrichment: found.raw,
        reason: found.failure ?? `enriched ${lead.domain} (${found.status}) in ${found.durationMs}ms`,
      },
      ctx,
    );

    // Suppression may have been added while the lookup was running.
    if (!suppressed) {
      suppressed = suppressionReason(repo, lead, brain);
      if (suppressed) lead = repo.flagInboundSuppression(id, suppressed, ctx);
    }
    const enrichment = found.enrichment && !suppressed ? withStoredFacts(repo, lead, found.enrichment, found.account, brain, deps.now()) : null;
    let routing = routeInboundLead(
      { email: lead.email, domain: lead.domain, enrichmentStatus: found.status, enrichment, suppressionReason: suppressed, failureReason: found.failure, owners: deps.config.owners, defaultOwner: repo.getWorkspace(lead.workspaceId)?.defaultOwner },
      brain,
    );
    if (routing.route !== "fallback_human" && found.account && (found.account.status === "disqualified" || found.account.qualificationStatus === "disqualified")) {
      routing = fallbackDecision("ICP review required: account is disqualified", deps.config.owners);
    }
    const done = await finishLead(deps, lead, enrichment, routing, brain, ctx);
    repo.finishRun({ id: run.id, status: "completed", createdCount: 1, duplicateCount: 0, rejectedCount: 0, suppressedCount: suppressed ? 1 : 0 }, ctx);
    return done;
  } catch (error) {
    const ctx = { actor, runId };
    repo.logFailure(ctx, "inbound", "inbound.process", error);
    const current = repo.getInboundLead(id) ?? initial;
    let result = current;
    if (current.status === "received" || current.status === "enriched") {
      const config = deps?.config ?? { ...loadInboundConfig(), ...options.config };
      const fallbackDeps: Deps = deps ?? { repo, ctx: { actor }, provider: new DryRunInboundProvider(), notifier: options.notifier ?? new DryRunSlackNotifier(), config, injected: false, now: () => new Date() };
      const routing = fallbackDecision(`processing error: ${message(error)}`, config.owners);
      try {
        result = await finishLead(fallbackDeps, current, null, routing, brain, ctx);
      } catch (fallbackError) {
        repo.logFailure(ctx, "inbound", "inbound.fallback", fallbackError);
        result = repo.getInboundLead(id) ?? current;
      }
    }
    if (runId !== null) {
      try {
        repo.finishRun({ id: runId, status: "failed", createdCount: 1, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0, error: message(error) }, ctx);
      } catch {
        // The run was already finished.
      }
    }
    return result;
  } finally {
    inFlight.delete(key);
  }
}

/** Saves the lead, then runs enrichment, routing and notification to completion. */
export async function handleInboundSubmission(email: unknown, options: InboundOptions = {}): Promise<InboundResult> {
  const captured = captureInbound(email, options);
  if (captured.duplicate) return captured;
  return { lead: await processInboundLead(captured.lead.id, options), duplicate: false };
}

/** Routes leads left unfinished by a stopped process to the fallback owner. */
export async function recoverStaleInbound(options: InboundOptions = {}): Promise<number> {
  const repo = options.repo ?? getStore().repo;
  const before = new Date(Date.now() - 2 * 60_000).toISOString();
  const stale = repo.listStaleInboundLeads(before);
  if (!stale.length) return 0;
  const deps = resolve(options);
  for (const lead of stale) {
    await finishLead(deps, lead, null, fallbackDecision("processing was interrupted", deps.config.owners), null, deps.ctx);
  }
  return stale.length;
}
