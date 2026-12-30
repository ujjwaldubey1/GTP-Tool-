import Exa from "exa-js";
import { EVIDENCE_KINDS, SIGNAL_TYPES, type EvidenceKind } from "../domain/constants";
import { normalizeDate, normalizeDomain, normalizeUrl } from "../domain/normalize";
import { BaseDiscoveryProvider, BaseSignalProvider, MAX_SIGNALS_PER_LOOKUP } from "./pipeline";
import type { AccountRef, DiscoveredAccount, FoundSignal, ProviderConfig, ProviderRequest } from "./types";

export type ExaSearchOptions = {
  type: "deep-lite" | "deep" | "deep-reasoning";
  numResults: number;
  systemPrompt: string;
  outputSchema: { type: "object"; properties: Record<string, unknown>; required: string[] };
  startPublishedDate?: string;
  contents: false;
};

/** The slice of the Exa SDK this adapter uses, so tests can inject a fake. */
export interface ExaSearchClient {
  search(query: string, options: ExaSearchOptions): Promise<unknown>;
}

export function createExaClient(config: ProviderConfig["exa"]): ExaSearchClient {
  if (!config.apiKey) throw new Error("EXA_API_KEY is not set");
  const client = new Exa(config.apiKey, { timeout: config.timeoutMs });
  return { search: (query, options) => client.search(query, options) };
}

const str = (description: string) => ({ type: "string", description });

export const DISCOVERY_SCHEMA: ExaSearchOptions["outputSchema"] = {
  type: "object",
  required: ["accounts"],
  properties: {
    accounts: {
      type: "array",
      description: "Distinct companies or protocols matching the query. Exclude news sites, directories and aggregators.",
      items: {
        type: "object",
        required: ["name", "website", "source_url", "icp_fit_score", "icp_fit_reasoning"],
        properties: {
          name: str("Company or protocol name."),
          website: str("Official company website domain, e.g. acme.xyz."),
          segment: str("One of: web3, ai-agents, fintech, saas, other."),
          source_url: str("Exact public URL of the page that shows this company matches the query."),
          source_date: str("Publication date of source_url as YYYY-MM-DD. Empty string if unknown."),
          icp_fit_score: { type: "integer", description: "0-100 fit for a security testing and smart contract audit provider." },
          icp_fit_reasoning: str("One sentence explaining the fit using only facts from the sources."),
        },
      },
    },
  },
};

export const SIGNAL_SCHEMA: ExaSearchOptions["outputSchema"] = {
  type: "object",
  required: ["signals"],
  properties: {
    signals: {
      type: "array",
      description: "Recent, dated public events about this specific company that suggest a need for security testing or audits.",
      items: {
        type: "object",
        required: ["signal_type", "description", "source_url", "signal_date"],
        properties: {
          signal_type: { type: "string", enum: [...SIGNAL_TYPES], description: "Category of the event." },
          description: str("One factual sentence describing what happened."),
          source_url: str("Exact public URL of the page reporting the event."),
          signal_date: str("Date the event was published as YYYY-MM-DD."),
          evidence_kind: {
            type: "string",
            enum: [...EVIDENCE_KINDS],
            description: "first_hand if published by the company itself, reported if by a third party, inferred if indirect.",
          },
        },
      },
    },
  },
};

const ICP_PROMPT =
  "You are researching prospects for Knox Labs, a security company offering smart contract scanning, penetration testing and secure code review. " +
  "Good fits are Web3 teams shipping smart contracts, startups shipping web apps or AI agents, and fintech or SaaS teams. " +
  "Use only information found in the search results. Never invent companies, URLs or dates.";

const SIGNAL_PROMPT =
  "Find recent public buying signals for the named company only. Categories: " +
  "contract_deployment (new smart contract deployment, audit need, or public Solidity/Rust/Move repo); " +
  "launch_or_funding (mainnet, testnet, token launch, exchange listing, grant or funding round); " +
  "security_hiring (smart contract, blockchain or security engineer job posts); " +
  "category_incident (recent security incident in the same category or chain, described neutrally); " +
  "leadership_post (founder or CTO post about security, audits or launch readiness); " +
  "new_security_leader (new CTO or Head of Security). " +
  "Only include events with a specific source URL and publication date. Return an empty list if none are found.";

type RawExa = {
  results?: { url?: string; publishedDate?: string }[];
  output?: { content?: unknown; grounding?: { citations?: { url?: string }[] }[] };
};

export function readList(raw: unknown, key: string): { items: Record<string, unknown>[]; response: RawExa } {
  const response = (raw ?? {}) as RawExa;
  let content = response.output?.content;
  if (typeof content === "string") content = JSON.parse(content);
  const list = (content as Record<string, unknown> | undefined)?.[key];
  if (!Array.isArray(list)) throw new Error(`missing output.content.${key}`);
  return { items: list.filter((i): i is Record<string, unknown> => !!i && typeof i === "object"), response };
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const orNull = (v: unknown): string | null => text(v) || null;

function publishedDateFor(response: RawExa, url: string | null): string | null {
  const target = normalizeUrl(url);
  if (!target) return null;
  const match = response.results?.find((r) => normalizeUrl(r.url) === target);
  return match?.publishedDate ? normalizeDate(match.publishedDate) : null;
}

function fitValue(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
}

class ExaBase {
  constructor(
    readonly client: ExaSearchClient,
    readonly searchType: "deep" | "deep-reasoning",
  ) {}

  request(operation: ProviderRequest["operation"], queryOrDomain: string, query: string, options: Omit<ExaSearchOptions, "type" | "contents">): ProviderRequest {
    const full: ExaSearchOptions = { ...options, type: this.searchType, contents: false };
    return {
      operation,
      endpoint: "POST /search",
      queryOrDomain,
      summary: { query, type: full.type, numResults: full.numResults, startPublishedDate: full.startPublishedDate ?? null },
      send: () => this.client.search(query, full),
    };
  }
}

export class ExaDiscoveryProvider extends BaseDiscoveryProvider {
  readonly name = "exa";
  private readonly exa: ExaBase;

  constructor(client: ExaSearchClient, config: Pick<ProviderConfig["exa"], "apiKey" | "searchType">) {
    super();
    this.exa = new ExaBase(client, config.searchType);
    if (config.apiKey) this.secrets = [config.apiKey];
  }

  protected buildRequest(query: string, limit: number, targetDomain: string | null): ProviderRequest {
    const search = targetDomain ? `${targetDomain} company overview` : query;
    const scope = targetDomain
      ? `Return only the company whose official website is ${targetDomain}.`
      : `Return at most ${limit} companies.`;
    return this.exa.request("discover_accounts", targetDomain ?? query, search, {
      numResults: Math.max(limit, 5),
      systemPrompt: `${ICP_PROMPT} ${scope}`,
      outputSchema: DISCOVERY_SCHEMA,
    });
  }

  protected parse(raw: unknown): DiscoveredAccount[] {
    const { items, response } = readList(raw, "accounts");
    return items.map((item) => {
      const sourceUrl = orNull(item.source_url);
      return {
        name: text(item.name),
        website: normalizeDomain(text(item.website)) ?? text(item.website),
        segment: orNull(item.segment)?.toLowerCase() ?? null,
        sourceUrl,
        sourceDate: orNull(item.source_date) ?? publishedDateFor(response, sourceUrl),
        icpFitScore: fitValue(item.icp_fit_score),
        icpFitReasoning: orNull(item.icp_fit_reasoning),
      };
    });
  }
}

export class ExaSignalProvider extends BaseSignalProvider {
  readonly name = "exa";
  private readonly exa: ExaBase;

  constructor(client: ExaSearchClient, config: Pick<ProviderConfig["exa"], "apiKey" | "searchType">) {
    super();
    this.exa = new ExaBase(client, config.searchType);
    if (config.apiKey) this.secrets = [config.apiKey];
  }

  protected buildRequest(account: AccountRef, now: Date): ProviderRequest {
    const since = new Date(now.getTime() - 90 * 86_400_000).toISOString();
    return this.exa.request(
      "find_signals",
      account.domain,
      `${account.name} (${account.domain}) recent launch, funding, smart contract, security hiring or leadership news`,
      {
        numResults: MAX_SIGNALS_PER_LOOKUP,
        startPublishedDate: since,
        systemPrompt: `${SIGNAL_PROMPT} Return at most ${MAX_SIGNALS_PER_LOOKUP} signals.`,
        outputSchema: SIGNAL_SCHEMA,
      },
    );
  }

  protected parse(raw: unknown): FoundSignal[] {
    const { items } = readList(raw, "signals");
    return items.map((item) => ({
      signalType: text(item.signal_type),
      description: text(item.description),
      sourceUrl: orNull(item.source_url),
      signalDate: orNull(item.signal_date),
      evidenceKind: (text(item.evidence_kind) || "inferred") as EvidenceKind,
    }));
  }
}
