import type { ExaSearchClient } from "./exa";

/** Hand-written sample responses in Exa's response shape. Fictional .example data only. */
export function exaResponse(content: Record<string, unknown>, results: { url: string; title?: string; publishedDate?: string }[] = []) {
  return {
    requestId: "fixture-request",
    results: results.map((r) => ({ id: r.url, title: r.title ?? r.url, ...r })),
    output: { content, grounding: [] },
  };
}

export const FIXTURE_DISCOVERY = exaResponse({
  accounts: [
    {
      name: "Nova Vault",
      website: "https://www.nova-vault.example/",
      segment: "web3",
      source_url: "https://blog.nova-vault.example/mainnet",
      source_date: "2026-12-22",
      icp_fit_score: 88,
      icp_fit_reasoning: "Fixture: DeFi vault protocol preparing a Solidity mainnet launch.",
    },
  ],
});

export const FIXTURE_SIGNALS = exaResponse({
  signals: [
    {
      signal_type: "launch_or_funding",
      description: "Nova Vault announced its mainnet launch date",
      source_url: "https://blog.nova-vault.example/mainnet",
      signal_date: "2026-12-22",
      evidence_kind: "first_hand",
    },
    {
      signal_type: "security_hiring",
      description: "Nova Vault posted a smart contract security engineer role",
      source_url: "https://jobs.example/nova-vault-security",
      signal_date: "2026-12-10",
      evidence_kind: "reported",
    },
    {
      signal_type: "leadership_post",
      description: "Founder mentioned audit readiness",
      signal_date: "2026-12-20",
      evidence_kind: "inferred",
    },
  ],
});

export const FIXTURE_NOW = new Date("2026-12-29T00:00:00Z");

export function createFixtureClient(): ExaSearchClient {
  return {
    async search(_query, options) {
      return "accounts" in options.outputSchema.properties ? FIXTURE_DISCOVERY : FIXTURE_SIGNALS;
    },
  };
}
