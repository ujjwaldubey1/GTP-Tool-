/** 2026 list prices used for estimated spend and avoided-cost tracking. */
export const COST_RATES = {
  exa_search_auto: 0.007,
  exa_search_deep: 0.012,
  exa_monitor: 0.002,
  hunter_finder_hit: 0.02,
  hunter_finder_miss: 0,
  hunter_verify: 0.01,
  zerobounce_verify: 0.0129,
  llm_draft: 0.003,
} as const;

export type CostRateName = keyof typeof COST_RATES;

export function verifierCostUsd(verifierName: string): number {
  if (verifierName === "hunter" || verifierName === "hunter-verifier") return COST_RATES.hunter_verify;
  if (verifierName === "millionverifier") return COST_RATES.zerobounce_verify;
  return COST_RATES.zerobounce_verify;
}

export function finderCostUsd(providerName: string, hit: boolean): number {
  if (!hit) return COST_RATES.hunter_finder_miss;
  if (providerName === "hunter") return COST_RATES.hunter_finder_hit;
  return COST_RATES.hunter_finder_hit;
}

export function exaSearchCostUsd(searchType: string | undefined): number {
  return searchType === "auto" ? COST_RATES.exa_search_auto : COST_RATES.exa_search_deep;
}
