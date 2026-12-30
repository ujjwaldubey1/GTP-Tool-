import { isSharedInbox } from "../enrichment/shared-inbox";
import { ProviderError, type EmailFinderProvider, type EmailFinderResult, type FinderName, type FinderPerson } from "./enrichment-types";
import { linkedinUrl, requestJson, splitPersonName, type FetchLike } from "./http";

export const DEFAULT_FINDER_ORDER: FinderName[] = ["prospeo", "hunter"];
export const HUNTER_TIMEOUT_MS = 10_000;

const asEmail = (v: unknown) => (typeof v === "string" && v.trim() && !v.includes("*") ? v.trim() : null);

function hunterErrorId(body: Record<string, unknown>): string {
  return (body.errors as { id?: string }[] | undefined)?.[0]?.id ?? "error";
}

export class ProspeoEmailFinder implements EmailFinderProvider {
  readonly name = "prospeo";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = 30_000,
  ) {}

  async findEmail(person: FinderPerson, domain: string): Promise<EmailFinderResult> {
    const linkedin = linkedinUrl(person.profileUrl);
    const { status, body } = await requestJson(
      this.fetcher,
      "https://api.prospeo.io/enrich-person",
      {
        method: "POST",
        headers: { "X-KEY": this.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          enrich_mobile: false,
          data: { full_name: person.name, company_website: domain, ...(linkedin ? { linkedin_url: linkedin } : {}) },
        }),
      },
      this.timeoutMs,
    );
    if (body.error === true && body.error_code === "NO_MATCH") return { email: null, raw: body };
    if (body.error === true || status >= 400) {
      throw new ProviderError(`prospeo HTTP ${status}: ${String(body.error_code ?? "error")}`, body);
    }
    const email = (body.person as { email?: { email?: unknown; revealed?: unknown } } | undefined)?.email;
    return { email: email?.revealed === false ? null : asEmail(email?.email), raw: body };
  }
}

export class HunterEmailFinder implements EmailFinderProvider {
  readonly name = "hunter";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = HUNTER_TIMEOUT_MS,
  ) {}

  async findEmail(person: FinderPerson, domain: string): Promise<EmailFinderResult> {
    const { firstName, lastName } = splitPersonName(person.name);
    const params = new URLSearchParams({ domain, first_name: firstName, last_name: lastName });
    const linkedin = linkedinUrl(person.profileUrl);
    if (linkedin) params.set("linkedin_handle", linkedin);
    const { status, body } = await requestJson(
      this.fetcher,
      `https://api.hunter.io/v2/email-finder?${params}`,
      { headers: { "X-API-KEY": this.apiKey } },
      this.timeoutMs,
    );
    if (status === 451) return { email: null, raw: body, optedOut: true };
    if (status === 404 || status === 202) return { email: null, raw: body };
    if (status === 429) throw new ProviderError("hunter HTTP 429: rate limited", body);
    if (status >= 400) throw new ProviderError(`hunter HTTP ${status}: ${hunterErrorId(body)}`, body);
    const email = asEmail((body.data as { email?: unknown } | undefined)?.email);
    if (email && isSharedInbox(email)) return { email: null, raw: body };
    return { email, raw: body };
  }
}

type MockAnswer = string | null | Error;

export class MockEmailFinder implements EmailFinderProvider {
  calls: { name: string; domain: string }[] = [];
  constructor(
    readonly name: string,
    private readonly answers: MockAnswer | Record<string, MockAnswer>,
  ) {}

  async findEmail(person: FinderPerson, domain: string): Promise<EmailFinderResult> {
    this.calls.push({ name: person.name, domain });
    const answer =
      this.answers !== null && typeof this.answers === "object" && !(this.answers instanceof Error)
        ? (this.answers[person.name] ?? null)
        : this.answers;
    if (answer instanceof Error) throw answer;
    return { email: answer, raw: { mock: true, provider: this.name, email: answer } };
  }
}
