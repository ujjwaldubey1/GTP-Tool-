import { loadBrain } from "../brain/loader";
import type { Draft, Repository } from "../db";
import { DRAFT_LIMITS } from "../domain/constants";
import { getActiveWorkspaceId } from "../workspace/context";
import { listEligibleTargets } from "./engine";
import { loadDraftConfig } from "./providers";
import type { WorkspaceVoiceSettings } from "./styles";
import { getWorkspaceVoiceSettings, listVoiceExamples, type VoiceExample } from "./voice-learning";

export type DraftRow = Draft & { company: string; domain: string; contact: string | null; email: string | null; blocked: boolean };
export type DraftTargetRow = { accountId: number; personId: number; contact: string; title: string | null; company: string; domain: string; signalDate: string };
export type DraftsView = {
  drafts: DraftRow[];
  targets: DraftTargetRow[];
  provider: { name: string; model: string; live: boolean; error: string | null };
  cap: number;
  capRemaining: number;
  voice: WorkspaceVoiceSettings;
  examples: VoiceExample[];
};

export function loadDraftsView(repo: Repository, demo: boolean): DraftsView {
  let provider: DraftsView["provider"] = { name: "dry-run", model: "deterministic-v1", live: false, error: null };
  let cap: number = DRAFT_LIMITS.defaultMaxPerRun;
  try {
    const config = loadDraftConfig();
    cap = config.maxDraftsPerRun;
    if (!demo) provider = { name: config.provider, model: config.model, live: config.provider !== "dry-run", error: config.missingKey ? `Set ${config.missingKey} in .env.local` : null };
  } catch (error) {
    provider = { ...provider, name: "invalid", error: error instanceof Error ? error.message : "Invalid DRAFT_PROVIDER" };
  }

  let targets: DraftTargetRow[] = [];
  try {
    const brain = loadBrain();
    targets = listEligibleTargets(repo, brain).map(({ account, person, brief }) => ({
      accountId: account.id,
      personId: person.id,
      contact: person.name,
      title: person.title,
      company: account.name,
      domain: account.domain,
      signalDate: brief.signal.date,
    }));
  } catch {
    provider = { ...provider, error: provider.error ?? "Fix the brain files before drafting" };
  }

  const accounts = new Map(repo.listAccounts().map((a) => [a.id, a]));
  const people = new Map(repo.listPeople().map((p) => [p.id, p]));
  const drafts = repo.listDrafts().map((d) => {
    const account = accounts.get(d.accountId);
    const person = d.personId ? people.get(d.personId) : undefined;
    const blocked = (d.status === "pending_review" || d.status === "approved") && (!person || repo.getPersonContactability(person.id).status !== "ELIGIBLE" || account?.qualificationStatus !== "shortlisted");
    return { ...d, company: account?.name ?? "", domain: account?.domain ?? "", contact: person?.name ?? null, email: person?.email ?? null, blocked };
  });

  const last = repo.latestRun("drafting");
  const used = last ? drafts.filter((d) => d.runId === last.id && d.researchBrief).length : 0;
  const workspaceId = getActiveWorkspaceId();
  return {
    drafts,
    targets,
    provider,
    cap,
    capRemaining: Math.max(0, cap - used),
    voice: getWorkspaceVoiceSettings(workspaceId, { repo }),
    examples: listVoiceExamples(workspaceId, { repo }),
  };
}
