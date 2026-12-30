import { loadBrain, syncSuppressionFromBrain } from "../brain/loader";
import { getStore, isTestDataset, type Repository, type Run, type WeeklyMetrics } from "../db";
import { PRODUCTION_LIMITS } from "../domain/constants";
import { evaluateTarget, generateDraftsBatch, type DraftTarget } from "../drafting/engine";
import { DeterministicDraftProvider, getDraftProvider } from "../drafting/providers";
import type { DraftGeneratorProvider } from "../drafting/types";
import { enrichAccountContacts } from "../enrichment/waterfall";
import { loadProviderConfig } from "../providers/config";
import { enrichmentReadiness, getEnrichmentProviders, loadEnrichmentConfig } from "../providers/enrichment";
import type { EnrichmentProviders } from "../providers/enrichment-types";
import { qualifyAccounts } from "../qualification/engine";
import { computeAndSaveWeeklyMetrics, isoWeekStart } from "./metrics";

export type MondayOptions = {
  dryRun?: boolean;
  maxEnrichments?: number;
  maxDrafts?: number;
  repo?: Repository;
  actor?: string;
  brainDir?: string;
  now?: Date;
  draftProvider?: DraftGeneratorProvider;
  enrichmentProviders?: EnrichmentProviders;
};

export type MondayFunnel = {
  total: number;
  suppressed: number;
  disqualified: number;
  held: number;
  qualified: number;
  enriched: number;
  enrichmentsUsed: number;
  enrichmentCap: number;
  candidates: number;
  deduped: number;
  capped: number;
  draftCap: number;
  dropped: number;
  queued: number;
};

export type MondayReport = {
  run: Run;
  dryRun: boolean;
  funnel: MondayFunnel;
  enrichmentNote: string;
  draftProvider: string;
  metrics: WeeklyMetrics;
  emailsSent: 0;
};

export function readMondayCap(value: number | string | undefined, fallback: number, ceiling: number): number {
  const n = typeof value === "number" ? value : Number(value?.trim() || NaN);
  if (!Number.isInteger(n) || n < 0) return fallback;
  return Math.min(n, ceiling);
}

const running = new WeakSet<Repository>();

/** Queues validated drafts for human review. This module never imports the sender. */
export async function runMondayLoop(options: MondayOptions = {}): Promise<MondayReport> {
  const store = options.repo ? null : getStore();
  const repo = options.repo ?? store!.repo;
  const dryRun = options.dryRun === true || (store !== null && isTestDataset(store.path));
  const actor = options.actor ?? "monday-run";
  const now = options.now ?? new Date();
  const brainDir = options.brainDir;
  const enrichmentCap = readMondayCap(options.maxEnrichments ?? process.env.MAX_MONDAY_ENRICHMENTS, PRODUCTION_LIMITS.defaultMondayEnrichments, PRODUCTION_LIMITS.maxMondayEnrichments);
  const draftCap = readMondayCap(options.maxDrafts ?? process.env.MAX_MONDAY_DRAFTS, PRODUCTION_LIMITS.defaultMondayDrafts, PRODUCTION_LIMITS.maxMondayDrafts);

  if (running.has(repo)) throw new Error("a Monday run is already in progress");
  running.add(repo);
  let runId: number | null = null;
  try {
    const brain = loadBrain({ dir: brainDir });
    const provider = dryRun ? new DeterministicDraftProvider() : (options.draftProvider ?? getDraftProvider());
    const run = repo.startRun("monday", { actor }, { target: isoWeekStart(now), dryRun, enrichmentCap, draftCap, provider: provider.name, brainVersion: brain.version });
    runId = run.id;
    const ctx = { actor, runId: run.id };
    const step = (name: string, reason: string, details: Record<string, unknown> = {}) =>
      repo.recordDecision({ entityType: "run", entityId: run.id, action: `monday.${name}`, outcome: "completed", reason, details }, ctx);

    // 1. suppress
    const sync = syncSuppressionFromBrain({ repo, actor, runId: run.id, dir: brainDir });
    const all = repo.listAccounts();
    const allowed = all.filter((a) => !repo.isDomainSuppressed(a.domain));
    step("suppress", `${all.length - allowed.length} of ${all.length} accounts suppressed`, { added: sync.added.length });

    // 2. qualify
    const qualification = qualifyAccounts(undefined, { repo, actor, brainDir, now });
    const q = qualification.funnel;
    const shortlisted = repo
      .listProcessingQueue()
      .filter((a) => a.qualificationStatus === "shortlisted")
      .sort((a, b) => (b.qualificationScore ?? 0) - (a.qualificationScore ?? 0) || a.id - b.id);
    step("qualify", `${shortlisted.length} accounts shortlisted`, { ...q, qualificationRunId: qualification.run.id });

    // 3. enrich (capped)
    const budget = { limit: enrichmentCap, used: 0 };
    let enriched = 0;
    let enrichmentNote = "skipped in dry run";
    if (!dryRun) {
      const config = loadEnrichmentConfig();
      const readiness = options.enrichmentProviders ? { ready: true, missing: [] } : enrichmentReadiness(config, loadProviderConfig().exa.apiKey);
      if (!readiness.ready) enrichmentNote = `skipped, missing ${readiness.missing.join(", ")}`;
      else if (enrichmentCap === 0) enrichmentNote = "disabled by MAX_MONDAY_ENRICHMENTS=0";
      else {
        const providers = options.enrichmentProviders ?? getEnrichmentProviders();
        const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
        const needs = shortlisted.filter(
          (a) =>
            !repo.listPeople(a.id).some((p) => repo.getPersonContactability(p.id).status === "ELIGIBLE") &&
            !repo.listAttempts({ accountId: a.id }).some((t) => t.createdAt >= since),
        );
        for (const account of needs.slice(0, enrichmentCap)) {
          if (budget.used >= budget.limit) break;
          await enrichAccountContacts(account.id, { repo, providers, caps: config.caps, actor, brainDir, budget });
          enriched++;
        }
        enrichmentNote = `${enriched} of ${needs.length} accounts enriched`;
        if (needs.length > enriched) {
          repo.recordDecision({ entityType: "run", entityId: run.id, action: "cap_reached", outcome: "held", reason: `MAX_MONDAY_ENRICHMENTS ${enrichmentCap} reached`, details: { cap: enrichmentCap, skipped: needs.length - enriched } }, ctx);
        }
      }
    }
    step("enrich", enrichmentNote, { enriched, used: budget.used, cap: enrichmentCap });

    // 4. dedupe
    const targets: DraftTarget[] = [];
    let deduped = 0;
    for (const stale of shortlisted) {
      const account = repo.getAccount(stale.id)!;
      for (const person of repo.listPeople(account.id)) {
        const { signal, result } = evaluateTarget(repo, account, person, brain, now);
        if (signal && repo.findActiveDraft(person.id, signal.id, signal.sourceUrl)) {
          deduped++;
          continue;
        }
        if (result.ok) targets.push({ accountId: account.id, personId: person.id });
      }
    }
    step("dedupe", `${deduped} already drafted, ${targets.length} new candidates`, { deduped, candidates: targets.length });

    // 5. cap, then queue for review
    const batch = targets.slice(0, draftCap);
    const capped = targets.length - batch.length;
    if (capped > 0) {
      repo.recordDecision({ entityType: "run", entityId: run.id, action: "cap_reached", outcome: "held", reason: `MAX_MONDAY_DRAFTS ${draftCap} reached; ${capped} skipped`, details: { cap: draftCap, skipped: capped } }, ctx);
    }
    const drafts = batch.length ? await generateDraftsBatch(batch, { repo, actor, brainDir, provider, maxDrafts: draftCap, now }) : null;
    const queued = drafts?.outcomes.filter((o) => o.status === "pending_review").length ?? 0;
    const dropped = batch.length - queued;
    step("queue", `${queued} drafts queued for human approval`, { queued, dropped, capped, draftRunId: drafts?.run.id ?? null });

    // 6. snapshot
    const metrics = computeAndSaveWeeklyMetrics(isoWeekStart(now), { repo, actor, runId: run.id });
    const funnel: MondayFunnel = {
      total: q.total,
      suppressed: q.suppressed,
      disqualified: q.disqualified,
      held: q.hold,
      qualified: shortlisted.length,
      enriched,
      enrichmentsUsed: budget.used,
      enrichmentCap,
      candidates: targets.length,
      deduped,
      capped,
      draftCap,
      dropped,
      queued,
    };
    step("funnel", `${funnel.suppressed} suppressed, ${funnel.qualified} qualified, ${deduped} deduped, ${capped} capped, ${queued} queued`, { ...funnel, dryRun, enrichmentNote, draftProvider: provider.name, emailsSent: 0 });
    const finished = repo.finishRun({ id: run.id, status: "completed", createdCount: queued, duplicateCount: deduped, rejectedCount: dropped, suppressedCount: funnel.suppressed }, ctx);
    return { run: finished, dryRun, funnel, enrichmentNote, draftProvider: provider.name, metrics, emailsSent: 0 };
  } catch (error) {
    repo.logFailure({ actor, runId }, "run", "monday.run", error);
    if (runId !== null) repo.finishRun({ id: runId, status: "failed", createdCount: 0, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0 }, { actor });
    throw error;
  } finally {
    running.delete(repo);
  }
}

/** True when a completed, non-dry Monday run already happened this ISO week. */
export function mondayRunDoneThisWeek(repo: Repository, now = new Date()): boolean {
  return repo.listRunsSince("monday", `${isoWeekStart(now)}T00:00:00.000Z`).some(
    (run) => run.status === "completed" && repo.listEvents({ runId: run.id, limit: 200 }).some((e) => e.action === "run.start" && e.details.dryRun === false),
  );
}
