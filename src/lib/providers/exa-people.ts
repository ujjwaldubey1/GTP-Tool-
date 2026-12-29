import { nowUtc } from "../domain/normalize";
import { ProviderError, type DiscoveredPerson, type PeopleDiscoveryProvider, type PeopleDiscoveryResult } from "./enrichment-types";
import { readList, type ExaSearchClient, type ExaSearchOptions } from "./exa";
import type { AccountRef } from "./types";

export const TARGET_PERSONAS = [
  "CTO",
  "Co-Founder",
  "CEO",
  "Head of Security",
  "CISO",
  "VP Engineering",
  "Lead Smart Contract Engineer",
];

const str = (description: string) => ({ type: "string", description });

export const PEOPLE_SCHEMA: ExaSearchOptions["outputSchema"] = {
  type: "object",
  required: ["people"],
  properties: {
    people: {
      type: "array",
      description: "Named people who currently hold a decision-making role at this specific company.",
      items: {
        type: "object",
        required: ["name", "title", "source_url"],
        properties: {
          name: str("Full name of the person."),
          title: str("Current job title at this company."),
          profile_url: str("Public profile URL of the person, such as LinkedIn, GitHub or X. Empty string if unknown."),
          source_url: str("Exact public URL of the page showing the person currently holds this role at this company."),
        },
      },
    },
  },
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export class ExaPeopleProvider implements PeopleDiscoveryProvider {
  readonly name = "exa";
  constructor(
    private readonly client: ExaSearchClient,
    private readonly searchType: "deep" | "deep-reasoning" = "deep",
  ) {}

  async findPeople(account: AccountRef, { maxPeople }: { maxPeople: number }): Promise<PeopleDiscoveryResult> {
    const raw = await this.client.search(`${account.name} (${account.domain}) CTO co-founder head of security engineering lead`, {
      type: this.searchType,
      numResults: 10,
      contents: false,
      systemPrompt:
        `Find up to ${maxPeople} people who currently work at ${account.name} (${account.domain}) in these roles: ${TARGET_PERSONAS.join(", ")}. ` +
        "Only include people whose current role is shown on a public page. Exclude former employees and people at similarly named companies. " +
        "Never invent names or URLs. Return an empty list if none are found.",
      outputSchema: PEOPLE_SCHEMA,
    });
    let items: Record<string, unknown>[];
    try {
      items = readList(raw, "people").items;
    } catch (error) {
      throw new ProviderError(error instanceof Error ? error.message : "unreadable response", raw);
    }
    const checkedAt = nowUtc();
    const people: DiscoveredPerson[] = items.map((item) => ({
      name: text(item.name),
      title: text(item.title) || null,
      profile_url: text(item.profile_url) || null,
      source_url: text(item.source_url) || null,
      checked_at: checkedAt,
    }));
    return { people, raw };
  }
}

export class MockPeopleProvider implements PeopleDiscoveryProvider {
  readonly name = "mock-people";
  calls = 0;
  constructor(private readonly people: DiscoveredPerson[]) {}
  async findPeople(): Promise<PeopleDiscoveryResult> {
    this.calls++;
    return { people: this.people, raw: { mock: true, people: this.people } };
  }
}
