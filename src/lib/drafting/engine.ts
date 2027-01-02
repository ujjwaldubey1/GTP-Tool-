import { loadBrain, syncSuppressionFromBrain, type Brain } from "../brain/loader";
import { getStore, type Account, type Draft, type Person, type Repository, type Run, type Signal } from "../db";
import { STYLE_PRESETS, type Outcome, type StylePreset } from "../domain/constants";
import { getActiveWorkspaceId } from "../workspace/context";
import { checkWorkspacePlanQuota } from "../billing/plans";
import { buildResearchBrief, selectTopSignal } from "./brief";
import { getDraftProvider, loadDraftConfig, readDraftCap } from "./providers";
import { getWorkspaceVoiceSettings, recentExamples } from "./voice-learning";
import type { BriefResult, DraftCandidate, DraftGeneratorProvider, GateReason, ResearchBrief, ValidationResult } from "./types";
import { describeFailures, validateDraft } from "./validator";

export type DraftOptions = {
  repo?: Repository;
  actor?: string;
  brainDir?: string;
  provider?: DraftGeneratorProvider;
  maxDrafts?: number;
  now?: Date;
  stylePreset?: StylePreset;
};

export type DraftTarget = { accountId: number; personId: number | null };

export type DraftOutcome = {
  accountId: number;
  domain: string;
  personId: number | null;
  status: "pending_review" | "dropped" | "skipped";
  reason: string;
  draft: Draft | null;
  brief: ResearchBrief | null;
  validation: ValidationResult | null;
  attempts: number;
};

export type DraftReport = {
  run: Run;
  provider: string;
  model: string;
  cap: number;
  generated: number;
  capReached: boolean;
  outcomes: DraftOutcome[];
};

const GATE_OUTCOME: Record<GateReason, Outcome> = {
  suppressed: "suppressed",
  not_shortlisted: "held",
  contact_not_eligible: "held",
  no_link_no_signal: "rejected",
  no_verified_proof: "held",
  product_not_configured: "held",
  duplicate_opportunity: "duplicate",
};

function suppressionFor(repo: Repository, account: Account, person: Person | null): string | null {
  const domain = repo.findSuppressionForDomain(account.domain);
  if (domain) return `suppressed domain ${domain.value}: ${domain.reason}`;
  const email = person?.email ?? person?.droppedEmail;
  return email && repo.isEmailSuppressed(email) ? "contact email is suppressed" : null;
}

function voiceGate(repo: Repository, stylePreset?: StylePreset) {
  const workspaceId = getActiveWorkspaceId();
  const settings = getWorkspaceVoiceSettings(workspaceId, { repo });
  const examples = recentExamples(workspaceId, { repo });
  return {
    settings: stylePreset ? { ...settings, activePreset: stylePreset } : settings,
    winning: examples.winning.map((e) => ({ subject: e.subject, body: e.body, reason: e.reason })),
    rejected: examples.rejected.map((e) => ({ subject: e.subject, body: e.body, reason: e.reason })),
  };
}

export function evaluateTarget(repo: Repository, account: Account, person: Person | null, brain: Brain, now = new Date(), stylePreset?: StylePreset): { signal: Signal | null; result: BriefResult } {
  const signals = repo.listSignals(account.id);
  const signal = selectTopSignal(account, signals, brain, now);
  const duplicate = !!(person && signal && repo.findActiveDraft(person.id, signal.id, signal.sourceUrl));
  const result = buildResearchBrief(account, person, signal, brain, { suppressed: suppressionFor(repo, account, person), duplicate, signals, now, voice: voiceGate(repo, stylePreset) });
  return { signal, result };
}

/** Contacts that currently pass the pre-draft gate. */
export function listEligibleTargets(repo: Repository, brain: Brain, now = new Date()): { account: Account; person: Person; brief: ResearchBrief }[] {
  return repo.listProcessingQueue().flatMap((account) => {
    if (account.qualificationStatus !== "shortlisted") return [];
    return repo.listPeople(account.id).flatMap((person) => {
      const { result } = evaluateTarget(repo, account, person, brain, now);
      return result.ok ? [{ account, person, brief: result.brief }] : [];
    });
  });
}

function providerError(error: unknown): string {
  const status = (error as { status?: unknown })?.status;
  if (typeof status === "number") return `provider returned HTTP ${status}`;
  if (error instanceof Error && error.message.startsWith("model ")) return error.message;
  return `provider call failed (${error instanceof Error ? error.name : "unknown"})`;
}

async function runDrafts(targets: (repo: Repository) => DraftTarget[], options: DraftOptions): Promise<DraftReport> {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const now = options.now ?? new Date();
  let brain: Brain;
  let provider: DraftGeneratorProvider;
  let cap: number;
  try {
    brain = loadBrain({ dir: options.brainDir });
    provider = options.provider ?? getDraftProvider();
    cap = options.maxDrafts !== undefined ? readDraftCap(options.maxDrafts) : loadDraftConfig().maxDraftsPerRun;
  } catch (error) {
    repo.logFailure({ actor }, "draft", "draft.run", error);
    throw error;
  }

  const queue = targets(repo);
  const run = repo.startRun("drafting", { actor }, { target: `${queue.length} contacts`, provider: provider.name, model: provider.model, cap, brainVersion: brain.version });
  const ctx = { actor, runId: run.id };
  const outcomes: DraftOutcome[] = [];
  let generated = 0;
  let capReached = false;
  const counts = { createdCount: 0, duplicateCount: 0, rejectedCount: 0, suppressedCount: 0 };

  try {
    syncSuppressionFromBrain({ repo, actor, runId: run.id, dir: options.brainDir });

    for (const target of queue) {
      const account = repo.getAccount(target.accountId);
      if (!account) throw new Error(`account ${target.accountId} not found`);
      const person = target.personId === null ? null : repo.getPerson(target.personId);
      if (target.personId !== null && person?.accountId !== account.id) throw new Error(`person ${target.personId} does not belong to ${account.domain}`);

      const base = { accountId: account.id, domain: account.domain, personId: person?.id ?? null };
      const ids = { accountId: account.id, personId: person?.id ?? null };
      const { signal, result } = evaluateTarget(repo, account, person, brain, now, options.stylePreset);

      if (!result.ok) {
        const reason = `${result.reason}: ${result.detail}`.slice(0, 500);
        let draft: Draft | null = null;
        if (result.reason === "duplicate_opportunity") {
          draft = repo.findActiveDraft(person!.id, signal!.id, signal!.sourceUrl);
          repo.recordDecision(
            { entityType: "draft", entityId: draft?.id, action: "draft.drop", outcome: "duplicate", reason, details: { domain: account.domain, personId: person!.id, signalId: signal!.id, sourceUrl: signal!.sourceUrl, dropReason: result.reason } },
            ctx,
          );
          counts.duplicateCount++;
        } else {
          draft = repo.saveDraft(
            { ...ids, signalId: signal?.id ?? null, status: "dropped", dropReason: reason, providerName: "gate", modelName: "none", outcome: GATE_OUTCOME[result.reason], details: { gate: result.reason } },
            ctx,
          ).draft;
          if (result.reason === "suppressed") counts.suppressedCount++;
          else counts.rejectedCount++;
        }
        outcomes.push({ ...base, status: "dropped", reason, draft, brief: null, validation: null, attempts: 0 });
        continue;
      }

      if (generated >= cap) {
        capReached = true;
        outcomes.push({ ...base, status: "skipped", reason: `cap_reached: MAX_DRAFTS_PER_RUN is ${cap}`, draft: null, brief: null, validation: null, attempts: 0 });
        continue;
      }
      const planGate = checkWorkspacePlanQuota(getActiveWorkspaceId(), "draft", { repo, actor, now });
      if (!planGate.ok) {
        outcomes.push({ ...base, status: "skipped", reason: planGate.reason, draft: null, brief: null, validation: null, attempts: 0 });
        continue;
      }
      generated++;

      const brief = result.brief;
      const row = {
        ...ids,
        signalId: brief.signal.id,
        citedSignalUrl: brief.signal.sourceUrl,
        citedProofUrl: brief.proof.url,
        researchBrief: brief,
        providerName: provider.name,
        modelName: provider.model,
        stylePreset: brief.voice.stylePreset ?? "direct_founder",
      };

      let candidate: DraftCandidate | null = null;
      let validation: ValidationResult | null = null;
      let attempts = 0;
      let failure: string | null = null;
      try {
        attempts++;
        candidate = await provider.generate({ brief });
        validation = validateDraft(candidate, brief, brain);
        if (!validation.ok && provider.live) {
          repo.recordDecision(
            { entityType: "draft", action: "draft.repair", outcome: "held", reason: describeFailures(validation).slice(0, 500), details: { domain: account.domain, personId: person!.id, failures: validation.failures.map((f) => f.id) } },
            ctx,
          );
          attempts++;
          candidate = await provider.generate({ brief, repair: { previous: candidate, failures: validation.failures } });
          validation = validateDraft(candidate, brief, brain);
        }
      } catch (error) {
        failure = `provider_error: ${providerError(error)}`;
      }

      const content = candidate && validation
        ? {
            subject: String(candidate.subject ?? "").slice(0, 500),
            body: String(candidate.body ?? "").slice(0, 5000),
            wordCount: validation.wordCount,
            sentenceCount: validation.sentenceCount,
            validatorChecks: validation.checks,
          }
        : {};
      const passed = !failure && !!validation?.ok;
      const dropReason = passed ? null : (failure ?? `validation_failed: ${describeFailures(validation!)}`).slice(0, 2000);
      const saved = repo.saveDraft(
        {
          ...row,
          ...content,
          status: passed ? "pending_review" : "dropped",
          dropReason,
          outcome: passed ? "created" : failure ? "failed" : "rejected",
          details: { attempts, model: provider.model, proofId: brief.proof.id, failures: validation?.failures.map((f) => f.id) ?? [] },
        },
        ctx,
      );

      if (saved.outcome === "duplicate") {
        counts.duplicateCount++;
        outcomes.push({ ...base, status: "dropped", reason: "duplicate_opportunity", draft: saved.draft, brief, validation, attempts });
      } else if (saved.draft.status === "pending_review") {
        counts.createdCount++;
        outcomes.push({ ...base, status: "pending_review", reason: "draft pending review", draft: saved.draft, brief, validation, attempts });
      } else {
        counts.rejectedCount++;
        outcomes.push({ ...base, status: "dropped", reason: saved.draft.dropReason!, draft: saved.draft, brief, validation, attempts });
      }
    }

    if (capReached) {
      const skipped = outcomes.filter((o) => o.status === "skipped");
      repo.recordDecision(
        {
          entityType: "run",
          entityId: run.id,
          action: "cap_reached",
          outcome: "held",
          reason: `MAX_DRAFTS_PER_RUN ${cap} reached; ${skipped.length} skipped`,
          details: { cap, generated, skipped: skipped.length, personIds: skipped.map((o) => o.personId) },
        },
        ctx,
      );
    }
    const finished = repo.finishRun({ id: run.id, status: "completed", ...counts }, { actor });
    return { run: finished, provider: provider.name, model: provider.model, cap, generated, capReached, outcomes };
  } catch (error) {
    repo.logFailure(ctx, "run", "draft.run", error);
    repo.finishRun({ id: run.id, status: "failed", ...counts }, { actor });
    throw error;
  }
}

export type StylePreview = {
  preset: StylePreset;
  candidate: DraftCandidate;
  validation: ValidationResult;
  brief: ResearchBrief;
};

export type PreviewResult =
  | { ok: true; previews: StylePreview[] }
  | { ok: false; reason: string };

/** Ephemeral side-by-side drafts. Does not insert into `drafts`. */
export async function previewDraftStyles(
  accountId: number,
  personId: number,
  presets: StylePreset[],
  options: DraftOptions = {},
): Promise<PreviewResult> {
  const repo = options.repo ?? getStore().repo;
  const now = options.now ?? new Date();
  const brain = loadBrain({ dir: options.brainDir });
  const provider = options.provider ?? getDraftProvider();
  const account = repo.getAccount(accountId);
  const person = repo.getPerson(personId);
  if (!account) return { ok: false, reason: "account not found" };
  if (!person || person.accountId !== account.id) return { ok: false, reason: "contact not found" };
  const chosen = [...new Set(presets)].filter((p): p is StylePreset => STYLE_PRESETS.includes(p));
  if (chosen.length < 1) return { ok: false, reason: "choose at least one style preset" };

  const previews: StylePreview[] = [];
  for (const preset of chosen) {
    const { result } = evaluateTarget(repo, account, person, brain, now, preset);
    if (!result.ok) return { ok: false, reason: `${result.reason}: ${result.detail}` };
    const candidate = await provider.generate({ brief: result.brief });
    const validation = validateDraft(candidate, result.brief, brain);
    previews.push({ preset, candidate, validation, brief: result.brief });
  }
  return { ok: true, previews };
}

/** Saves one previewed style as a pending_review draft. */
export function queuePreviewDraft(accountId: number, personId: number, preset: StylePreset, options: DraftOptions = {}): Promise<DraftReport> {
  return generateDraftForAccount(accountId, { ...options, personId, stylePreset: preset, maxDrafts: 1 });
}

/** Drafts for one contact, or for every contact at the account. */
export function generateDraftForAccount(accountId: number, options: DraftOptions & { personId?: number } = {}): Promise<DraftReport> {
  return runDrafts((repo) => {
    if (options.personId !== undefined) return [{ accountId, personId: options.personId }];
    const people = repo.listPeople(accountId);
    return people.length ? people.map((p) => ({ accountId, personId: p.id })) : [{ accountId, personId: null }];
  }, options);
}

/** Drafts for the given contacts, or for every contact at a shortlisted account. */
export function generateDraftsBatch(targets?: DraftTarget[], options: DraftOptions = {}): Promise<DraftReport> {
  return runDrafts((repo) => {
    if (targets) return targets;
    return repo
      .listProcessingQueue()
      .filter((a) => a.qualificationStatus === "shortlisted")
      .sort((a, b) => (b.qualificationScore ?? 0) - (a.qualificationScore ?? 0) || a.id - b.id)
      .flatMap((a) => repo.listPeople(a.id).map((p) => ({ accountId: a.id, personId: p.id })));
  }, options);
}
