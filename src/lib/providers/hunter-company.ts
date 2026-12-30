import { normalizeDomain, normalizeUrl, nowUtc } from "../domain/normalize";
import type { InboundEnrichment, InboundEnrichmentProvider, InboundLookupResult } from "../inbound/types";
import { HUNTER_TIMEOUT_MS } from "./email-finders";
import { ProviderError } from "./enrichment-types";
import { requestJson, type FetchLike } from "./http";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export class HunterCompanyProvider implements InboundEnrichmentProvider {
  readonly name = "hunter";
  readonly mode = "live" as const;
  readonly endpoint = "GET /companies/find";

  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = HUNTER_TIMEOUT_MS,
  ) {}

  async lookup(domain: string): Promise<InboundLookupResult> {
    const params = new URLSearchParams({ domain });
    const { status, body } = await requestJson(
      this.fetcher,
      `https://api.hunter.io/v2/companies/find?${params}`,
      { headers: { "X-API-KEY": this.apiKey } },
      this.timeoutMs,
    );
    if (status === 404 || status === 202) return { enrichment: null, raw: body };
    if (status === 429) throw new ProviderError("hunter HTTP 429: rate limited", body);
    if (status >= 400) {
      const id = (body.errors as { id?: string }[] | undefined)?.[0]?.id ?? "error";
      throw new ProviderError(`hunter HTTP ${status}: ${id}`, body);
    }
    const data = body.data && typeof body.data === "object" ? (body.data as Record<string, unknown>) : {};
    const companyName = text(data.name);
    const foundDomain = normalizeDomain(text(data.domain) || domain);
    const sourceUrl = normalizeUrl(text(data.site) ? (text(data.site).startsWith("http") ? text(data.site) : `https://${text(data.site)}`) : `https://${domain}`);
    if (!companyName || !foundDomain || foundDomain !== domain || !sourceUrl) return { enrichment: null, raw: body };
    const enrichment: InboundEnrichment = {
      companyName,
      domain,
      segment: null,
      sourceUrl,
      sourceDate: nowUtc().slice(0, 10),
      fitScore: null,
      fitSummary: text(data.description) || null,
      stack: [],
      signal: null,
      contact: null,
    };
    return { enrichment, raw: body };
  }
}

export class FallbackInboundProvider implements InboundEnrichmentProvider {
  readonly name: string;
  readonly mode: "live" | "dry_run";
  readonly endpoint: string;

  constructor(
    private readonly primary: InboundEnrichmentProvider,
    private readonly fallback: InboundEnrichmentProvider | null,
  ) {
    this.name = fallback ? `${primary.name}+${fallback.name}` : primary.name;
    this.mode = primary.mode === "live" || fallback?.mode === "live" ? "live" : "dry_run";
    this.endpoint = fallback ? `${primary.endpoint} -> ${fallback.endpoint}` : primary.endpoint;
  }

  async lookup(domain: string): Promise<InboundLookupResult> {
    try {
      const first = await this.primary.lookup(domain);
      if (first.enrichment || !this.fallback) return first;
    } catch (error) {
      if (!this.fallback) throw error;
    }
    return this.fallback.lookup(domain);
  }
}
