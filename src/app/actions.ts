"use server";

import { revalidatePath } from "next/cache";
import { getStore, isTestDataset, openStore, type Account, type EnrichmentAttempt, type EventLogEntry, type ProviderRawLog, type Signal } from "@/lib/db";
import { enrichAccountContacts, type EnrichmentReport } from "@/lib/enrichment/waterfall";
import { isBrainFile } from "@/lib/brain/files";
import { BrainError, loadBrain, saveBrainFile, syncSuppressionFromBrain, type SaveResult } from "@/lib/brain/loader";
import { parseBrainFile } from "@/lib/brain/schemas";
import { qualifyAccounts, type Funnel } from "@/lib/qualification/engine";
import { generateDraftForAccount, generateDraftsBatch, listEligibleTargets } from "@/lib/drafting/engine";
import { DeterministicDraftProvider, getDraftProvider } from "@/lib/drafting/providers";
import type { ValidationResult } from "@/lib/drafting/types";
import { approveDraft, rejectDraft, validateEdit } from "@/lib/outbound/approval";
import { exportCrmCsv } from "@/lib/outbound/crm-export";
import { logReply } from "@/lib/outbound/replies";
import { sendApprovedDraft } from "@/lib/outbound/sender";
import type { ReplyOutcome } from "@/lib/domain/constants";
import {
  enrichmentReadiness,
  FIXTURE_DOMAIN,
  getEnrichmentProviders,
  getFixtureEnrichmentProviders,
  loadEnrichmentConfig,
} from "@/lib/providers/enrichment";
import { runDiscovery, runSignalLookup, type RunDeps, type RunSummary } from "@/lib/discovery/runs";
import { getProviders, loadProviderConfig, providerReady, type DiscoveryReport, type SignalReport } from "@/lib/providers";
import { LIMITS, type Outcome, type SuppressionType } from "@/lib/domain/constants";
import { importAccountsCsv, type ImportReport } from "@/lib/import/accounts-csv";
import { runMondayLoop } from "@/lib/production/monday-run";
import { applyActiveWorkspaceFromCookie, getActiveWorkspaceId, setActiveWorkspaceCookie } from "@/lib/workspace/context";
import { purgeExpiredCache } from "@/lib/cache/enrichment-cache";
import { clearWorkspaceSecret, saveWorkspaceSecret } from "@/lib/security/crypto";
import { isByokKeyName } from "@/lib/security/keys";
import { prefillFromUrl } from "@/lib/workspace/prefill";
import { createWorkspaceWithBrain, switchWorkspace, WorkspaceError, type CreateWorkspaceInput } from "@/lib/workspace/service";

function operator(): string {
  return process.env.GTM_OPERATOR?.trim() || "operator";
}

async function readyStore() {
  const store = getStore();
  await applyActiveWorkspaceFromCookie();
  return store;
}

export async function switchWorkspaceAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { repo } = await readyStore();
    switchWorkspace(id, { repo });
    await setActiveWorkspaceCookie(id);
    revalidatePath("/");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not switch workspace." };
  }
}

export async function createWorkspaceAction(input: CreateWorkspaceInput): Promise<{ ok: true; slug: string } | { ok: false; error: string }> {
  try {
    const { repo } = await readyStore();
    const created = createWorkspaceWithBrain(input, { repo, actor: operator() });
    await setActiveWorkspaceCookie(created.id);
    revalidatePath("/");
    revalidatePath("/onboarding");
    return { ok: true, slug: created.slug };
  } catch (error) {
    return { ok: false, error: error instanceof WorkspaceError || error instanceof Error ? error.message : "Could not create workspace." };
  }
}

export async function prefillWorkspaceAction(url: string) {
  return prefillFromUrl(url);
}

export type ImportActionResult = { ok: true; report: ImportReport } | { ok: false; error: string };

export async function importCsvAction(formData: FormData): Promise<ImportActionResult> {
  const { repo } = getStore();
  const ctx = { actor: operator() };
  try {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      repo.recordRejection("run", "import.csv", "no CSV file provided", ctx);
      return { ok: false, error: "Choose a non-empty CSV file." };
    }
    if (file.size > LIMITS.csvMaxBytes) {
      repo.recordRejection("run", "import.csv", "CSV file too large", ctx, { fileName: file.name });
      return { ok: false, error: "CSV file is larger than 1 MB." };
    }
    const report = importAccountsCsv(repo, await file.text(), { actor: ctx.actor, fileName: file.name });
    return { ok: true, report };
  } catch (error) {
    console.error(error);
    return { ok: false, error: "Import failed. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

export type SuppressionActionResult = { outcome: string; reason: string };

export async function addSuppressionAction(input: {
  type: SuppressionType;
  value: string;
  reason: string;
  addedBy: string;
}): Promise<SuppressionActionResult> {
  const { repo } = getStore();
  const addedBy = typeof input?.addedBy === "string" ? input.addedBy.trim() : "";
  try {
    const result = repo.addSuppression(input, { actor: addedBy.slice(0, LIMITS.actorMax) || operator() });
    return { outcome: result.outcome, reason: result.reason };
  } catch (error) {
    console.error(error);
    return { outcome: "failed", reason: "Could not save suppression. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

function discoveryDeps(): RunDeps | { error: string } {
  const { repo, demo } = getStore();
  const config = loadProviderConfig();
  const ready = demo ? { ready: false, reason: "Live provider calls are disabled on the demo dataset" } : providerReady(config);
  if (!ready.ready) {
    const error = ready.reason ?? "provider unavailable";
    repo.recordRejection("run", "discovery.run", error, { actor: operator() });
    return { error };
  }
  return { repo, providers: getProviders(config), caps: config.caps, actor: operator() };
}

function summarize({ run, callsUsed, callsRemaining, callLimit }: RunSummary): RunSummary {
  return { run, callsUsed, callsRemaining, callLimit };
}

export type DiscoveryActionResult =
  | { ok: true; report: DiscoveryReport; summary: RunSummary }
  | { ok: false; error: string };

export async function discoverAction(query: string): Promise<DiscoveryActionResult> {
  try {
    const deps = discoveryDeps();
    if ("error" in deps) return { ok: false, error: deps.error };
    const result = await runDiscovery(deps, String(query ?? ""));
    return { ok: true, report: result.discovery, summary: summarize(result) };
  } catch (error) {
    console.error(error instanceof Error ? error.message : "discovery failed");
    return { ok: false, error: "Discovery failed. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

export type SignalActionResult =
  | { ok: true; report: SignalReport; summary: RunSummary }
  | { ok: false; error: string };

export async function traceSignalsAction(accountId: number): Promise<SignalActionResult> {
  try {
    const account = getStore().repo.getAccount(accountId);
    if (!account) return { ok: false, error: "Account not found." };
    const deps = discoveryDeps();
    if ("error" in deps) return { ok: false, error: deps.error };
    const result = await runSignalLookup(deps, [account]);
    const report = result.lookups[0]?.report;
    if (!report) return { ok: false, error: "Call cap reached." };
    return { ok: true, report, summary: summarize(result) };
  } catch (error) {
    console.error(error instanceof Error ? error.message : "signal lookup failed");
    return { ok: false, error: "Signal lookup failed. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

export type AccountDetail = { account: Account; signals: Signal[]; rawLogs: ProviderRawLog[] };

export async function loadAccountDetailAction(accountId: number): Promise<AccountDetail | null> {
  const { repo } = getStore();
  const account = repo.getAccount(accountId);
  if (!account) return null;
  const signals = repo
    .listSignals(account.id)
    .sort((a, b) => (b.totalScore ?? -1) - (a.totalScore ?? -1));
  const logs = new Map<number, ProviderRawLog>();
  for (const log of repo.listRawLogs({ queryOrDomain: account.domain, limit: 10 })) logs.set(log.id, log);
  for (const id of [account.rawLogId, ...signals.map((s) => s.rawLogId)]) {
    if (id && !logs.has(id)) {
      const log = repo.getRawLog(id);
      if (log) logs.set(id, log);
    }
  }
  return { account, signals, rawLogs: [...logs.values()].sort((a, b) => b.id - a.id) };
}

export async function loadRawLogAction(id: number): Promise<ProviderRawLog | null> {
  return getStore().repo.getRawLog(id);
}

export type EnrichActionResult = { ok: true; report: EnrichmentReport } | { ok: false; error: string };

export async function enrichContactsAction(accountId: number): Promise<EnrichActionResult> {
  const { repo, demo } = getStore();
  try {
    const config = loadEnrichmentConfig();
    const readiness = enrichmentReadiness(config, loadProviderConfig().exa.apiKey);
    const target = repo.getAccount(accountId);
    if (!target) return { ok: false, error: "Account not found." };
    const [decision] = qualifyAccounts([target.id], { repo, actor: operator() }).accounts;
    if (decision.status !== "shortlisted") {
      repo.recordDecision(
        { entityType: "account", entityId: target.id, action: "enrichment_blocked_unqualified", outcome: decision.status === "suppressed" ? "suppressed" : "held", reason: `qualification status is ${decision.status}`, details: { domain: target.domain, reasons: decision.reasons } },
        { actor: operator() },
      );
      return { ok: false, error: `Enrichment blocked: ${target.domain} is ${decision.status}. ${decision.reasons[0]}` };
    }
    if (demo || !readiness.ready) {
      const scratch = openStore(":memory:");
      try {
        const account = scratch.repo.createAccount(
          { name: "Nova Vault", website: FIXTURE_DOMAIN, segment: "web3", sourceUrl: `https://blog.${FIXTURE_DOMAIN}/mainnet`, sourceDate: "2026-12-22" },
          { actor: operator() },
        ).record!;
        const report = await enrichAccountContacts(account.id, {
          repo: scratch.repo,
          providers: getFixtureEnrichmentProviders(),
          caps: config.caps,
          actor: operator(),
          operatorSelected: true,
        });
        return { ok: true, report };
      } finally {
        scratch.close();
      }
    }
    const report = await enrichAccountContacts(accountId, { repo, providers: getEnrichmentProviders(), caps: config.caps, actor: operator() });
    return { ok: true, report };
  } catch (error) {
    if (error instanceof BrainError) return { ok: false, error: `Fix the brain files first. ${error.message}` };
    console.error(error instanceof Error ? error.name : "enrichment failed");
    return { ok: false, error: "Enrichment failed. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

export async function loadTrailAction(personId: number): Promise<EnrichmentAttempt[]> {
  const { repo } = getStore();
  const person = repo.getPerson(personId);
  if (!person) return [];
  const own = repo.listAttempts({ personId });
  const runs = new Set(own.map((a) => a.runId));
  const discovery = repo
    .listAttempts({ accountId: person.accountId })
    .filter((a) => a.personId === null && (runs.has(a.runId) || own.length === 0));
  return [...discovery, ...own].sort((a, b) => a.id - b.id);
}

export type QualifyActionResult = { ok: true; funnel: Funnel; suppressionAdded: number } | { ok: false; error: string };

export async function runQualificationAction(): Promise<QualifyActionResult> {
  try {
    const report = qualifyAccounts(undefined, { repo: getStore().repo, actor: operator() });
    return { ok: true, funnel: report.funnel, suppressionAdded: report.suppressionAdded.length };
  } catch (error) {
    if (error instanceof BrainError) return { ok: false, error: `Fix the brain files first. ${error.message}` };
    console.error(error instanceof Error ? error.message : "qualification failed");
    return { ok: false, error: "Qualification failed. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

export async function validateBrainFileAction(filename: string, content: string): Promise<string[]> {
  if (!isBrainFile(filename)) return ["Unknown brain file."];
  const result = parseBrainFile(filename, content);
  return result.ok ? [] : result.errors;
}

export async function saveBrainFileAction(filename: string, content: string, expectedHash: string): Promise<SaveResult> {
  try {
    return saveBrainFile(filename, content, { repo: getStore().repo, actor: operator(), expectedHash: String(expectedHash ?? "") });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "brain save failed");
    return { ok: false, errors: ["Could not save the file. Check the activity timeline."] };
  } finally {
    revalidatePath("/");
  }
}

export async function syncSuppressionAction(): Promise<{ ok: true; added: number; existing: number } | { ok: false; error: string }> {
  try {
    const result = syncSuppressionFromBrain({ repo: getStore().repo, actor: operator() });
    return { ok: true, added: result.added.length, existing: result.existing };
  } catch (error) {
    return { ok: false, error: error instanceof BrainError ? error.message : "Suppression sync failed." };
  } finally {
    revalidatePath("/");
  }
}

export type DraftActionResult = { ok: true; pending: number; dropped: number; skipped: number; reasons: string[] } | { ok: false; error: string };

export async function generateDraftAction(personId: number | null): Promise<DraftActionResult> {
  const { repo, demo } = getStore();
  try {
    const provider = demo ? new DeterministicDraftProvider() : getDraftProvider();
    const options = { repo, actor: operator(), provider };
    let report;
    if (personId === null) {
      const targets = listEligibleTargets(repo, loadBrain()).map(({ account, person }) => ({ accountId: account.id, personId: person.id }));
      report = await generateDraftsBatch(targets, options);
    } else {
      const person = repo.getPerson(personId);
      if (!person) return { ok: false, error: "Contact not found." };
      report = await generateDraftForAccount(person.accountId, { ...options, personId: person.id });
    }
    const of = (s: string) => report.outcomes.filter((o) => o.status === s);
    return { ok: true, pending: of("pending_review").length, dropped: of("dropped").length, skipped: of("skipped").length, reasons: of("dropped").map((o) => o.reason).slice(0, 3) };
  } catch (error) {
    if (error instanceof BrainError) return { ok: false, error: `Fix the brain files first. ${error.message}` };
    if (error instanceof Error && /^(Missing|Unknown DRAFT_PROVIDER)/.test(error.message)) return { ok: false, error: error.message };
    console.error(error instanceof Error ? error.name : "drafting failed");
    return { ok: false, error: "Drafting failed. Check the activity timeline." };
  } finally {
    revalidatePath("/");
  }
}

export type OutboundActionResult = { ok: true; message: string } | { ok: false; error: string };

async function outboundAction(label: string, body: () => OutboundActionResult | Promise<OutboundActionResult>): Promise<OutboundActionResult> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof BrainError) return { ok: false, error: `Fix the brain files first. ${error.message}` };
    console.error(error instanceof Error ? error.name : `${label} failed`);
    return { ok: false, error: `${label} failed. Check the activity timeline.` };
  } finally {
    revalidatePath("/");
  }
}

const text = (value: unknown, max = 5000) => (typeof value === "string" ? value.slice(0, max) : "");

export async function validateDraftEditAction(draftId: number, subject: string, body: string): Promise<ValidationResult | null> {
  try {
    const draft = getStore().repo.getDraft(draftId);
    return draft?.researchBrief ? validateEdit(draft, text(subject, 500), text(body)) : null;
  } catch {
    return null;
  }
}

export async function approveDraftAction(draftId: number, input: { approverName: string; subject: string; body: string }): Promise<OutboundActionResult> {
  return outboundAction("Approval", () => {
    const r = approveDraft(draftId, { approverName: text(input?.approverName, 200), editedSubject: text(input?.subject, 500), editedBody: text(input?.body) }, { repo: getStore().repo });
    return r.ok ? { ok: true, message: `Approved by ${r.approval.approverName}.` } : { ok: false, error: `${r.code}: ${r.detail}` };
  });
}

export async function rejectDraftAction(draftId: number, input: { approverName: string; reason: string }): Promise<OutboundActionResult> {
  return outboundAction("Rejection", () => {
    const r = rejectDraft(draftId, { approverName: text(input?.approverName, 200), reason: text(input?.reason, 500) }, { repo: getStore().repo });
    return r.ok ? { ok: true, message: `Rejected by ${r.approval.approverName}.` } : { ok: false, error: `${r.code}: ${r.detail}` };
  });
}

export async function sendDraftAction(draftId: number): Promise<OutboundActionResult> {
  const { repo, path } = getStore();
  return outboundAction("Send", async () => {
    const r = await sendApprovedDraft(draftId, { repo, actor: operator(), dryRun: isTestDataset(path) });
    return r.ok ? { ok: true, message: `${r.send.status} for ${r.send.recipientEmail}.` } : { ok: false, error: `${r.code}: ${r.detail}` };
  });
}

export async function logReplyAction(sendId: number, input: { outcome: ReplyOutcome; notes: string }): Promise<OutboundActionResult> {
  return outboundAction("Reply logging", () => {
    const r = logReply(sendId, { outcome: input?.outcome, notes: text(input?.notes, 2001) }, { repo: getStore().repo, actor: operator() });
    if (!r.ok) return { ok: false, error: `${r.code}: ${r.detail}` };
    const extra = r.suppressed ? ` ${r.suppressed} is now suppressed.` : r.invalidated ? ` ${r.invalidated} is now invalid.` : "";
    return { ok: true, message: `Logged ${r.reply.outcome}.${extra}` };
  });
}

export async function exportCrmAction(): Promise<{ ok: true; csv: string; total: number } | { ok: false; error: string }> {
  try {
    const { csv, summary } = exportCrmCsv({ repo: getStore().repo, actor: operator() });
    return { ok: true, csv, total: summary.total };
  } catch (error) {
    console.error(error instanceof Error ? error.name : "crm export failed");
    return { ok: false, error: "CRM export failed." };
  } finally {
    revalidatePath("/");
  }
}

export async function runMondayDryRunAction(): Promise<OutboundActionResult> {
  return outboundAction("Monday run", async () => {
    const report = await runMondayLoop({ dryRun: true, actor: operator() });
    return { ok: true, message: `Queued ${report.funnel.queued} drafts for review. No emails were sent.` };
  });
}

export async function loadEventsAction(outcome: Outcome | "all"): Promise<EventLogEntry[]> {
  const { repo } = getStore();
  return repo.listEvents(outcome === "all" ? { limit: 100 } : { outcome, limit: 100 });
}

export async function saveWorkspaceSecretAction(keyName: string, value: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { repo } = await readyStore();
    if (!isByokKeyName(keyName)) return { ok: false, error: "Unsupported key name." };
    saveWorkspaceSecret(getActiveWorkspaceId(), keyName, value, { repo, actor: operator() });
    revalidatePath("/");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save key." };
  }
}

export async function clearWorkspaceSecretAction(keyName: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { repo } = await readyStore();
    if (!isByokKeyName(keyName)) return { ok: false, error: "Unsupported key name." };
    clearWorkspaceSecret(getActiveWorkspaceId(), keyName, { repo, actor: operator() });
    revalidatePath("/");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not clear key." };
  }
}

export async function purgeExpiredCacheAction(): Promise<{ ok: true; purged: number } | { ok: false; error: string }> {
  try {
    const { repo } = await readyStore();
    const purged = purgeExpiredCache(repo, { actor: operator() });
    revalidatePath("/");
    return { ok: true, purged };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not purge cache." };
  }
}
