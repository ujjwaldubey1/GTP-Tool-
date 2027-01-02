import type { Repository } from "../db";
import { getWorkspaceSecret } from "../security/crypto";
import { getActiveWorkspaceId } from "../workspace/context";
import { AttioCrmProvider } from "./attio";
import { DryRunCrmProvider } from "./dry-run";
import { HubSpotCrmProvider } from "./hubspot";
import type { CrmSyncProvider } from "./types";
import type { FetchLike } from "../providers/http";

export function resolveCrmSecrets(
  repo: Repository,
  env: Record<string, string | undefined> = process.env,
): { hubspot: string | null; attio: string | null } {
  const workspaceId = getActiveWorkspaceId();
  return {
    hubspot: getWorkspaceSecret(workspaceId, "HUBSPOT_ACCESS_TOKEN", { repo, env }),
    attio: getWorkspaceSecret(workspaceId, "ATTIO_API_KEY", { repo, env }),
  };
}

export function getCrmProvider(options: {
  repo: Repository;
  env?: Record<string, string | undefined>;
  dryRun?: boolean;
  fetcher?: FetchLike;
  provider?: CrmSyncProvider;
}): CrmSyncProvider {
  if (options.provider) return options.provider;
  if (options.dryRun) return new DryRunCrmProvider();
  const secrets = resolveCrmSecrets(options.repo, options.env ?? process.env);
  if (secrets.hubspot) return new HubSpotCrmProvider({ token: secrets.hubspot, fetcher: options.fetcher });
  if (secrets.attio) return new AttioCrmProvider({ token: secrets.attio, fetcher: options.fetcher });
  return new DryRunCrmProvider();
}
