"use server";

import { revalidatePath } from "next/cache";
import { getStore, openStore, type Account, type EnrichmentAttempt, type EventLogEntry, type ProviderRawLog, type Signal } from "@/lib/db";
import { enrichAccountContacts, type EnrichmentReport } from "@/lib/enrichment/waterfall";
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

function operator(): string {
  return process.env.GTM_OPERATOR?.trim() || "operator";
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

export async function loadEventsAction(outcome: Outcome | "all"): Promise<EventLogEntry[]> {
  const { repo } = getStore();
  return repo.listEvents(outcome === "all" ? { limit: 100 } : { outcome, limit: 100 });
}
