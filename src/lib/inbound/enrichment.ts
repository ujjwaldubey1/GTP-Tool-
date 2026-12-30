import { EVIDENCE_KINDS, SIGNAL_TYPES, type EvidenceKind } from "../domain/constants";
import { normalizeDate, normalizeDomain, normalizeUrl } from "../domain/normalize";
import { loadProviderConfig } from "../providers/config";
import { resolveProviderEnv } from "../security/runtime-env";
import { createExaClient, type ExaSearchClient, type ExaSearchOptions } from "../providers/exa";
import { FallbackInboundProvider, HunterCompanyProvider } from "../providers/hunter-company";
import type { InboundEnrichment, InboundEnrichmentProvider, InboundLookupResult } from "./types";

const str = (description: string) => ({ type: "string", description });

export const INBOUND_SCHEMA: ExaSearchOptions["outputSchema"] = {
  type: "object",
  required: ["name", "website", "source_url"],
  properties: {
    name: str("Company or protocol name. Empty string if the company cannot be identified."),
    website: str("Official company website domain."),
    segment: str("One of: web3, defi, crypto, blockchain, testnet, ai-agents, fintech, saas, payments, audit-firm, other."),
    source_url: str("Exact public URL of the page identifying this company."),
    source_date: str("Publication date of source_url as YYYY-MM-DD. Empty string if unknown."),
    icp_fit_score: { type: "integer", description: "0-100 fit for a security testing and smart contract audit provider." },
    icp_fit_reasoning: str("One sentence using only facts from the sources."),
    stack: { type: "array", items: { type: "string" }, description: "Programming languages, blockchains and frameworks the sources explicitly name for this company." },
    signal_type: { type: "string", enum: [...SIGNAL_TYPES, "none"], description: "Category of the most recent relevant public event, or none." },
    signal_description: str("One factual sentence about that event. Empty string if none."),
    signal_url: str("Exact public URL reporting that event. Empty string if none."),
    signal_date: str("Publication date of that event as YYYY-MM-DD. Empty string if none."),
    signal_evidence: { type: "string", enum: [...EVIDENCE_KINDS], description: "first_hand if published by the company, reported if by a third party, otherwise inferred." },
  },
};

const PROMPT =
  "Identify the company that owns the given domain for the active workspace product. " +
  "Report only facts stated in the search results. List a language, chain or framework only if a source names it for this company. " +
  "Include at most one recent dated event: a contract deployment, launch or funding, security hiring, security incident, leadership post or new security leader. " +
  "If the company cannot be identified, return empty strings.";

type RawExa = {
  results?: { url?: string; publishedDate?: string }[];
  output?: { content?: unknown; grounding?: { citations?: { url?: string }[] }[] };
};

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const orNull = (v: unknown): string | null => text(v) || null;

export function parseInboundResponse(raw: unknown, domain: string): InboundEnrichment | null {
  const response = (raw ?? {}) as RawExa;
  let content = response.output?.content;
  if (typeof content === "string") content = JSON.parse(content);
  if (!content || typeof content !== "object") return null;
  const c = content as Record<string, unknown>;

  const cited = new Set(
    [...(response.results ?? []), ...(response.output?.grounding ?? []).flatMap((g) => g.citations ?? [])]
      .map((r) => normalizeUrl(r.url))
      .filter((u): u is string => u !== null),
  );
  const evidenceUrl = (v: unknown) => {
    const url = normalizeUrl(text(v));
    return url && cited.has(url) ? url : null;
  };

  const name = text(c.name);
  const sourceUrl = evidenceUrl(c.source_url);
  if (!name || !sourceUrl || normalizeDomain(text(c.website)) !== domain) return null;

  const published = response.results?.find((r) => normalizeUrl(r.url) === sourceUrl)?.publishedDate;
  const score = typeof c.icp_fit_score === "number" && c.icp_fit_score >= 0 && c.icp_fit_score <= 100 ? Math.round(c.icp_fit_score) : null;
  const signalType = text(c.signal_type);
  const signalUrl = evidenceUrl(c.signal_url);

  return {
    companyName: name,
    domain,
    segment: orNull(c.segment)?.toLowerCase() ?? null,
    sourceUrl,
    sourceDate: normalizeDate(text(c.source_date)) ?? normalizeDate(published),
    fitScore: score,
    fitSummary: orNull(c.icp_fit_reasoning),
    stack: Array.isArray(c.stack) ? c.stack.map(text).filter(Boolean) : [],
    signal:
      signalType && signalType !== "none" && signalUrl
        ? { signalType, description: text(c.signal_description), sourceUrl: signalUrl, signalDate: orNull(c.signal_date), evidenceKind: (text(c.signal_evidence) || "inferred") as EvidenceKind }
        : null,
    contact: null,
  };
}

export class ExaInboundProvider implements InboundEnrichmentProvider {
  readonly name = "exa";
  readonly mode = "live" as const;
  readonly endpoint = "POST /search";

  constructor(private readonly client: ExaSearchClient) {}

  async lookup(domain: string): Promise<InboundLookupResult> {
    const raw = await this.client.search(`${domain} company overview, technology stack and recent launch or security news`, {
      type: "deep-lite",
      numResults: 8,
      systemPrompt: `${PROMPT} The domain is ${domain}.`,
      outputSchema: INBOUND_SCHEMA,
      contents: false,
    });
    try {
      return { enrichment: parseInboundResponse(raw, domain), raw };
    } catch (error) {
      return { enrichment: null, raw, parseError: error instanceof Error ? error.message : String(error) };
    }
  }
}

/** Fictional companies for zero-spend demos. Real domains are never invented. */
export const INBOUND_FIXTURES: Record<string, InboundEnrichment> = {
  "nova-vault.example": {
    companyName: "Nova Vault",
    domain: "nova-vault.example",
    segment: "defi",
    sourceUrl: "https://blog.nova-vault.example/mainnet",
    sourceDate: "2026-12-22",
    fitScore: 88,
    fitSummary: "DeFi vault protocol preparing its mainnet launch",
    stack: ["Solidity", "Ethereum"],
    signal: {
      signalType: "launch_or_funding",
      description: "Nova Vault announced its mainnet launch for the vault protocol",
      sourceUrl: "https://blog.nova-vault.example/mainnet",
      signalDate: "2026-12-22",
      evidenceKind: "first_hand",
    },
    contact: null,
  },
  "ledger-pay.example": {
    companyName: "Ledger Pay",
    domain: "ledger-pay.example",
    segment: "fintech",
    sourceUrl: "https://ledger-pay.example/careers",
    sourceDate: "2026-12-18",
    fitScore: 64,
    fitSummary: "Payments platform handling merchant payouts",
    stack: ["Next.js", "TypeScript", "PostgreSQL"],
    signal: {
      signalType: "security_hiring",
      description: "Ledger Pay opened a security engineer role",
      sourceUrl: "https://ledger-pay.example/careers",
      signalDate: "2026-12-18",
      evidenceKind: "first_hand",
    },
    contact: null,
  },
};

export class DryRunInboundProvider implements InboundEnrichmentProvider {
  readonly name = "dry-run-inbound";
  readonly mode = "dry_run" as const;
  readonly endpoint = "fixture";

  async lookup(domain: string): Promise<InboundLookupResult> {
    const fixture = INBOUND_FIXTURES[domain] ?? null;
    return { enrichment: fixture ? structuredClone(fixture) : null, raw: { fixture: fixture ? domain : null } };
  }
}

export function getInboundProvider(timeoutMs: number, env: Record<string, string | undefined> = process.env): InboundEnrichmentProvider {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  const { exa } = loadProviderConfig(env);
  const hunterKey = env.HUNTER_API_KEY?.trim() || null;
  const hunter = hunterKey ? new HunterCompanyProvider(hunterKey, fetch, Math.min(timeoutMs, 10_000)) : null;
  if (exa.apiKey) return new FallbackInboundProvider(new ExaInboundProvider(createExaClient({ ...exa, timeoutMs })), hunter);
  if (hunter) return hunter;
  return new DryRunInboundProvider();
}
