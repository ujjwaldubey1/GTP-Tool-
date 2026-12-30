import { loadBrain } from "../brain/loader";
import { nowUtc, normalizeTimestamp, normalizeUrl } from "../domain/normalize";
import { TARGET_PERSONAS } from "./exa-people";
import { ProviderError, type DiscoveredPerson, type PeopleDiscoveryProvider, type PeopleDiscoveryResult } from "./enrichment-types";
import { HUNTER_TIMEOUT_MS } from "./email-finders";
import { linkedinUrl, requestJson, type FetchLike } from "./http";
import type { AccountRef } from "./types";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function personaKeywords(dir?: string): string[] {
  try {
    return loadBrain({ dir }).personas.personas.flatMap((p) => [p.title, ...p.keywords]).map((k) => k.toLowerCase());
  } catch {
    return TARGET_PERSONAS.map((t) => t.toLowerCase());
  }
}

export function matchesBuyerTitle(title: string | null, keywords: string[]): boolean {
  const value = (title ?? "").toLowerCase();
  if (!value) return false;
  return keywords.some((keyword) => keyword && value.includes(keyword));
}

function sourceFromHunter(row: Record<string, unknown>): string | null {
  const sources = Array.isArray(row.sources) ? row.sources : [];
  const first = sources[0] && typeof sources[0] === "object" ? (sources[0] as { uri?: unknown }) : null;
  return normalizeUrl(text(first?.uri)) ?? normalizeUrl(text(row.linkedin));
}

function checkedAtFromHunter(row: Record<string, unknown>): string {
  const sources = Array.isArray(row.sources) ? row.sources : [];
  const first = sources[0] && typeof sources[0] === "object" ? (sources[0] as { extracted_on?: unknown; last_seen_on?: unknown }) : null;
  return normalizeTimestamp(text(first?.extracted_on) || text(first?.last_seen_on)) ?? nowUtc();
}

export class HunterDomainSearchPeopleProvider implements PeopleDiscoveryProvider {
  readonly name = "hunter";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = HUNTER_TIMEOUT_MS,
    private readonly keywords: string[] = personaKeywords(),
  ) {}

  async findPeople(account: AccountRef, { maxPeople }: { maxPeople: number }): Promise<PeopleDiscoveryResult> {
    const params = new URLSearchParams({
      domain: account.domain,
      type: "personal",
      limit: String(Math.max(1, maxPeople)),
    });
    const { status, body } = await requestJson(
      this.fetcher,
      `https://api.hunter.io/v2/domain-search?${params}`,
      { headers: { "X-API-KEY": this.apiKey } },
      this.timeoutMs,
    );
    if (status === 404 || status === 202) return { people: [], raw: body };
    if (status === 429) throw new ProviderError("hunter HTTP 429: rate limited", body);
    if (status >= 400) {
      const id = (body.errors as { id?: string }[] | undefined)?.[0]?.id ?? "error";
      throw new ProviderError(`hunter HTTP ${status}: ${id}`, body);
    }
    const emails = Array.isArray((body.data as { emails?: unknown } | undefined)?.emails)
      ? ((body.data as { emails: unknown[] }).emails)
      : [];
    const people: DiscoveredPerson[] = [];
    for (const item of emails) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (text(row.type) && text(row.type) !== "personal") continue;
      const first = text(row.first_name);
      const last = text(row.last_name);
      const name = `${first} ${last}`.trim();
      const title = text(row.position) || null;
      if (!name || !matchesBuyerTitle(title, this.keywords)) continue;
      const source_url = sourceFromHunter(row);
      if (!source_url) continue;
      people.push({
        name,
        title,
        profile_url: linkedinUrl(text(row.linkedin) || null),
        source_url,
        checked_at: checkedAtFromHunter(row),
      });
      if (people.length >= maxPeople) break;
    }
    return { people, raw: body };
  }
}

/** Ask the next people source only when the primary source returns no decision-makers. */
export class FallbackPeopleProvider implements PeopleDiscoveryProvider {
  readonly name: string;
  constructor(
    private readonly primary: PeopleDiscoveryProvider,
    private readonly fallback: PeopleDiscoveryProvider | null,
  ) {
    this.name = fallback ? `${primary.name}+${fallback.name}` : primary.name;
  }

  async findPeople(account: AccountRef, options: { maxPeople: number }): Promise<PeopleDiscoveryResult> {
    const first = await this.primary.findPeople(account, options);
    if (first.people.length > 0 || !this.fallback) return first;
    const second = await this.fallback.findPeople(account, options);
    return { people: second.people, raw: { primary: first.raw, fallback: second.raw, used: this.fallback.name } };
  }
}
