import { resolveProviderEnv } from "../security/runtime-env";
import type { CallBudget, ProviderCaps, ProviderConfig, ProviderName } from "./types";

export const DEFAULT_CAPS: ProviderCaps = { maxCallsPerRun: 10, maxAccountsPerDiscovery: 15 };
/** Environment values can lower or raise caps only up to these ceilings. */
export const CAP_CEILINGS: ProviderCaps = { maxCallsPerRun: 50, maxAccountsPerDiscovery: 50 };

const PROVIDERS: ProviderName[] = ["exa"];

function readCap(raw: string | undefined, fallback: number, ceiling: number): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  if (parsed < 1) return fallback;
  return Math.min(parsed, ceiling);
}

export function loadProviderConfig(env: Record<string, string | undefined> = process.env): ProviderConfig {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  const provider = (env.GTM_PROVIDER?.trim() || "exa") as ProviderName;
  if (!PROVIDERS.includes(provider)) throw new Error(`Unknown GTM_PROVIDER "${provider}"`);
  return {
    provider,
    caps: {
      maxCallsPerRun: readCap(env.MAX_EXA_CALLS_PER_RUN, DEFAULT_CAPS.maxCallsPerRun, CAP_CEILINGS.maxCallsPerRun),
      maxAccountsPerDiscovery: readCap(
        env.MAX_ACCOUNTS_PER_DISCOVERY,
        DEFAULT_CAPS.maxAccountsPerDiscovery,
        CAP_CEILINGS.maxAccountsPerDiscovery,
      ),
    },
    exa: {
      apiKey: env.EXA_API_KEY?.trim() || null,
      searchType: env.EXA_SEARCH_TYPE?.trim() === "deep-reasoning" ? "deep-reasoning" : "deep",
      timeoutMs: 90_000,
    },
  };
}

export function createBudget(limit: number): CallBudget {
  let used = 0;
  return {
    limit,
    get used() {
      return used;
    },
    get remaining() {
      return Math.max(limit - used, 0);
    },
    tryTake() {
      if (used >= limit) return false;
      used++;
      return true;
    },
  };
}
