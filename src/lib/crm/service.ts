import { getStore, type Account, type Person, type Repository } from "../db";
import type { CrmSyncEntityType, CrmSyncStatus } from "../domain/constants";
import { runWithWorkspace } from "../workspace/context";
import { getCrmProvider, resolveCrmSecrets } from "./provider";
import { maxCrmSyncsPerRun } from "./limits";
import { safeCrmError } from "./redact";
import type { CrmPullSummary, CrmSyncProvider, CrmSyncSummary } from "./types";
import type { FetchLike } from "../providers/http";

export type CrmSyncOptions = {
  repo?: Repository;
  actor?: string;
  env?: Record<string, string | undefined>;
  dryRun?: boolean;
  maxSyncs?: number;
  includeUnverified?: boolean;
  fetcher?: FetchLike;
  provider?: CrmSyncProvider;
  workspaceId?: string;
};

function repoOf(options: CrmSyncOptions): Repository {
  return options.repo ?? getStore().repo;
}

function actorOf(options: CrmSyncOptions): string {
  return options.actor?.trim() || process.env.GTM_OPERATOR?.trim() || "cli";
}

function hasApprovedOrSentOutreach(repo: Repository, person: Person): boolean {
  const drafts = repo.listDrafts().filter((draft) => draft.personId === person.id && (draft.status === "approved" || draft.status === "sent"));
  if (drafts.length > 0) return true;
  const email = person.email?.trim().toLowerCase();
  return !!email && repo.listSends().some((send) => send.recipientEmail === email && send.status !== "failed");
}

function contactEligible(repo: Repository, person: Person, includeUnverified: boolean): boolean {
  if (!person.email) return false;
  if (repo.isEmailSuppressed(person.email) || repo.isDomainSuppressed(person.email.split("@")[1] ?? "")) return false;
  if (!includeUnverified && person.emailVerificationStatus !== "valid") return false;
  return hasApprovedOrSentOutreach(repo, person);
}

function secretsForRedact(options: CrmSyncOptions, repo: Repository): string[] {
  const env = options.env ?? process.env;
  const resolved = resolveCrmSecrets(repo, env);
  return [env.HUBSPOT_ACCESS_TOKEN, env.ATTIO_API_KEY, env.DATABASE_URL, resolved.hubspot, resolved.attio].filter((value): value is string => !!value?.trim());
}

async function withWorkspace<T>(workspaceId: string | undefined, fn: () => Promise<T>): Promise<T> {
  return workspaceId ? runWithWorkspace(workspaceId, fn) : fn();
}

export async function pushWorkspaceToCrm(workspaceId: string, options: CrmSyncOptions = {}): Promise<CrmSyncSummary> {
  return withWorkspace(workspaceId, async () => {
    const repo = repoOf(options);
    const actor = actorOf(options);
    const env = options.env ?? process.env;
    const dryRun = options.dryRun === true;
    const provider = getCrmProvider({ repo, env, dryRun, fetcher: options.fetcher, provider: options.provider });
    const cap = maxCrmSyncsPerRun(env, options.maxSyncs);
    const status: CrmSyncStatus = dryRun || provider.name === "dry_run" ? "dry_run" : "synced";
    const summary: CrmSyncSummary = { provider: provider.name, pushed: 0, skipped: 0, errors: 0, capReached: false, details: [] };
    const includeUnverified = options.includeUnverified === true;
    const secrets = secretsForRedact(options, repo);

    const consume = (): boolean => {
      if (summary.pushed >= cap) {
        if (!summary.capReached) {
          summary.capReached = true;
          repo.recordDecision(
            { entityType: "run", action: "cap_reached", outcome: "held", reason: "MAX_CRM_SYNCS_PER_RUN reached", details: { cap, provider: provider.name } },
            { actor },
          );
          summary.details.push("cap_reached");
        }
        return false;
      }
      return true;
    };

    const remember = (entityType: CrmSyncEntityType, localId: number, remoteId: string) => {
      repo.upsertCrmSyncLink({ provider: provider.name, entityType, localId, remoteId, status, lastError: null }, { actor });
    };

    for (const account of repo.listAccounts()) {
      if (summary.capReached) break;
      if (repo.isDomainSuppressed(account.domain) || account.qualificationStatus === "suppressed") {
        summary.skipped += 1;
        repo.recordDecision({ entityType: "account", entityId: account.id, action: "crm.skip", outcome: "suppressed", reason: `${account.domain} is suppressed` }, { actor });
        continue;
      }
      const people = repo.listPeople(account.id).filter((person) => contactEligible(repo, person, includeUnverified));
      if (people.length === 0) {
        summary.skipped += 1;
        continue;
      }
      if (account.qualificationStatus !== "shortlisted") {
        summary.skipped += 1;
        continue;
      }
      if (!consume()) break;

      let companyRemoteId: string;
      try {
        const pushed = await provider.pushCompany(account);
        companyRemoteId = pushed.remoteId;
        remember("account", account.id, companyRemoteId);
        summary.pushed += 1;
        summary.details.push(`account ${account.domain} ${pushed.action}`);
      } catch (error) {
        const message = safeCrmError(error, secrets);
        summary.errors += 1;
        repo.upsertCrmSyncLink({ provider: provider.name, entityType: "account", localId: account.id, remoteId: `error-${account.id}`, status: "error", lastError: message }, { actor });
        continue;
      }

      for (const person of people) {
        if (!consume()) break;
        let contactRemoteId: string;
        try {
          const pushed = await provider.pushContact(person, companyRemoteId);
          contactRemoteId = pushed.remoteId;
          remember("person", person.id, contactRemoteId);
          summary.pushed += 1;
          summary.details.push(`person ${person.email} ${pushed.action}`);
        } catch (error) {
          const message = safeCrmError(error, secrets);
          summary.errors += 1;
          repo.upsertCrmSyncLink({ provider: provider.name, entityType: "person", localId: person.id, remoteId: `error-person-${person.id}`, status: "error", lastError: message }, { actor });
          continue;
        }

        const email = person.email!.toLowerCase();
        for (const send of repo.listSends().filter((row) => row.recipientEmail === email && row.status !== "failed")) {
          if (!consume()) break;
          try {
            const pushed = await provider.pushActivity({ kind: "send", send }, contactRemoteId);
            remember("send", send.id, pushed.remoteId);
            summary.pushed += 1;
          } catch (error) {
            summary.errors += 1;
            const message = safeCrmError(error, secrets);
            repo.upsertCrmSyncLink({ provider: provider.name, entityType: "send", localId: send.id, remoteId: `error-send-${send.id}`, status: "error", lastError: message }, { actor });
          }
          for (const reply of repo.listReplies(send.id)) {
            if (!consume()) break;
            try {
              const pushed = await provider.pushActivity({ kind: "reply", reply }, contactRemoteId);
              remember("reply", reply.id, pushed.remoteId);
              summary.pushed += 1;
            } catch (error) {
              summary.errors += 1;
              const message = safeCrmError(error, secrets);
              repo.upsertCrmSyncLink({ provider: provider.name, entityType: "reply", localId: reply.id, remoteId: `error-reply-${reply.id}`, status: "error", lastError: message }, { actor });
            }
          }
        }
      }
    }

    repo.recordDecision(
      { entityType: "run", action: "crm.push", outcome: "completed", reason: `pushed ${summary.pushed} CRM records via ${provider.name}`, details: { ...summary } },
      { actor },
    );
    return summary;
  });
}

export async function pullWorkspaceFromCrm(workspaceId: string, options: CrmSyncOptions = {}): Promise<CrmPullSummary> {
  return withWorkspace(workspaceId, async () => {
    const repo = repoOf(options);
    const actor = actorOf(options);
    const env = options.env ?? process.env;
    const dryRun = options.dryRun === true;
    const provider = getCrmProvider({ repo, env, dryRun, fetcher: options.fetcher, provider: options.provider });
    const summary: CrmPullSummary = { provider: provider.name, pulled: 0, details: [] };
    const links = repo.listCrmSyncLinks().filter((link) => link.provider === provider.name && link.entityType === "account" && link.status !== "error");
    const remoteIds = links.map((link) => link.remoteId);
    if (remoteIds.length === 0) return summary;
    const updates = dryRun ? [] : await provider.pullDealUpdates(remoteIds);
    for (const update of updates) {
      const link = links.find((row) => row.remoteId === update.remoteCompanyId);
      if (!link) continue;
      repo.updateCrmRemoteStage(link.id, update.dealStage, { actor });
      summary.pulled += 1;
      summary.details.push(`${update.remoteCompanyId} ${update.dealStage}`);
    }
    repo.recordDecision(
      { entityType: "run", action: "crm.pull", outcome: "completed", reason: `pulled ${summary.pulled} deal stages via ${provider.name}`, details: { pulled: summary.pulled, provider: provider.name } },
      { actor },
    );
    return summary;
  });
}

export function activeCrmProviderName(repo: Repository, env: Record<string, string | undefined> = process.env): CrmSyncProvider["name"] {
  return getCrmProvider({ repo, env }).name;
}

export function listEligibleCrmAccounts(repo: Repository): Account[] {
  return repo.listAccounts().filter((account) => !repo.isDomainSuppressed(account.domain) && account.qualificationStatus === "shortlisted");
}
