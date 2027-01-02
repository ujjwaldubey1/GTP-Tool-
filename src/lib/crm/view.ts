import type { CrmSyncLink, Repository } from "../db";
import { activeCrmProviderName } from "./service";

export type CrmSyncView = {
  provider: "hubspot" | "attio" | "dry_run";
  providerLabel: string;
  syncedAccounts: number;
  syncedContacts: number;
  links: CrmSyncLink[];
};

const LABELS = { hubspot: "HubSpot", attio: "Attio", dry_run: "Dry-run" } as const;

export function loadCrmSyncView(repo: Repository, env: Record<string, string | undefined> = process.env): CrmSyncView {
  const provider = activeCrmProviderName(repo, env);
  const links = repo.listCrmSyncLinks();
  return {
    provider,
    providerLabel: LABELS[provider],
    syncedAccounts: links.filter((link) => link.entityType === "account" && link.status !== "error").length,
    syncedContacts: links.filter((link) => link.entityType === "person" && link.status !== "error").length,
    links,
  };
}
