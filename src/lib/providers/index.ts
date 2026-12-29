import { loadProviderConfig } from "./config";
import { createExaClient, ExaDiscoveryProvider, ExaSignalProvider, type ExaSearchClient } from "./exa";
import type { ProviderConfig, ProviderName, Providers } from "./types";

export * from "./types";
export { createBudget, loadProviderConfig } from "./config";

type Overrides = { exaClient?: ExaSearchClient };

const registry: Record<ProviderName, (config: ProviderConfig, overrides: Overrides) => Providers> = {
  exa: (config, overrides) => {
    const client = overrides.exaClient ?? createExaClient(config.exa);
    return {
      discovery: new ExaDiscoveryProvider(client, config.exa),
      signals: new ExaSignalProvider(client, config.exa),
    };
  },
};

export function getProviders(config: ProviderConfig = loadProviderConfig(), overrides: Overrides = {}): Providers {
  return registry[config.provider](config, overrides);
}

export function providerReady(config: ProviderConfig = loadProviderConfig()): { ready: boolean; reason: string | null } {
  if (config.provider === "exa" && !config.exa.apiKey) return { ready: false, reason: "EXA_API_KEY is not set in .env.local" };
  return { ready: true, reason: null };
}
