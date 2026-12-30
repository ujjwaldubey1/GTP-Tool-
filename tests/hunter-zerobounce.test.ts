import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Account, Repository, Store } from "../src/lib/db";
import { enrichAccountContacts } from "../src/lib/enrichment/waterfall";
import { HunterEmailFinder } from "../src/lib/providers/email-finders";
import { HunterEmailVerifier, ZeroBounceEmailVerifier } from "../src/lib/providers/email-verifiers";
import { getEnrichmentProviders, loadEnrichmentConfig, selectVerifierName } from "../src/lib/providers/enrichment";
import type { EnrichmentProviders } from "../src/lib/providers/enrichment-types";
import { MockPeopleProvider } from "../src/lib/providers/exa-people";
import { FallbackPeopleProvider, HunterDomainSearchPeopleProvider } from "../src/lib/providers/hunter-people";
import { splitPersonName, type FetchLike } from "../src/lib/providers/http";
import { checkHealth } from "../src/lib/production/health";
import { ctx, exampleAccount, memoryStore } from "./helpers";

const HUNTER_KEY = "hunter-live-key-1234";
const ZEROBOUNCE_KEY = "zb-live-key-5678";

let store: Store;
let repo: Repository;
beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
});
afterEach(() => store.close());

const caps = loadEnrichmentConfig({}).caps;

function account(): Account {
  const a = repo.createAccount({ ...exampleAccount, name: "nova-vault.example", website: "nova-vault.example" }, ctx).record!;
  return repo.updateAccount({ id: a.id, status: "qualified" }, ctx).record!;
}

function reply(handler: (url: string) => { status: number; body: unknown }, seen: string[] = []): FetchLike {
  return async (url) => {
    seen.push(url);
    const { status, body } = handler(url);
    return new Response(JSON.stringify(body), { status });
  };
}

function dumpLogs(): string {
  return JSON.stringify([repo.listAttempts(), repo.listAllEvents(), repo.listRawLogs()]);
}

describe("Hunter.io v2 adapters", () => {
  it("splits first_name and last_name, returns a hit, and skips shared inboxes", async () => {
    expect(splitPersonName("Alice Smith")).toEqual({ firstName: "Alice", lastName: "Smith" });
    const seen: string[] = [];
    const finder = new HunterEmailFinder(
      HUNTER_KEY,
      reply((url) => {
        expect(url).toContain("first_name=Alice");
        expect(url).toContain("last_name=Smith");
        expect(url).not.toContain("full_name=");
        expect(url).not.toContain(HUNTER_KEY);
        return { status: 200, body: { data: { email: "alice@nova-vault.example", score: 92, verification: { status: "valid" }, sources: [], provenance: "hunter" } } };
      }, seen),
    );
    const hit = await finder.findEmail({ name: "Alice Smith", title: "CTO", profileUrl: null }, "nova-vault.example");
    expect(hit.email).toBe("alice@nova-vault.example");
    expect(seen[0]).toContain("/email-finder?");

    const shared = await new HunterEmailFinder(
      HUNTER_KEY,
      reply(() => ({ status: 200, body: { data: { email: "hello@nova-vault.example" } } })),
    ).findEmail({ name: "Alice Smith", title: "CTO", profileUrl: null }, "nova-vault.example");
    expect(shared.email).toBeNull();
  });

  it("falls back to Hunter Domain Search with type=personal when Exa returns 0 people", async () => {
    const seen: string[] = [];
    const hunter = new HunterDomainSearchPeopleProvider(
      HUNTER_KEY,
      reply((url) => {
        expect(url).toContain("/domain-search?");
        expect(url).toContain("type=personal");
        expect(url).toContain("limit=3");
        expect(url).not.toContain(HUNTER_KEY);
        return {
          status: 200,
          body: {
            data: {
              emails: [
                {
                  value: "alice@nova-vault.example",
                  type: "personal",
                  first_name: "Alice",
                  last_name: "Smith",
                  position: "CTO",
                  linkedin: "https://linkedin.com/in/alice-smith",
                  sources: [{ uri: "https://nova-vault.example/team", extracted_on: "2026-12-20" }],
                },
                {
                  value: "intern@nova-vault.example",
                  type: "personal",
                  first_name: "Idle",
                  last_name: "Intern",
                  position: "Intern",
                  sources: [{ uri: "https://nova-vault.example/team" }],
                },
              ],
            },
          },
        };
      }, seen),
      10_000,
      ["cto"],
    );
    const people = new FallbackPeopleProvider(new MockPeopleProvider([]), hunter);
    const found = await people.findPeople({ id: 1, name: "Nova Vault", domain: "nova-vault.example" }, { maxPeople: 3 });
    expect(found.people).toHaveLength(1);
    expect(found.people[0]).toMatchObject({
      name: "Alice Smith",
      title: "CTO",
      profile_url: "https://linkedin.com/in/alice-smith",
      source_url: "https://nova-vault.example/team",
    });
    expect(found.people[0].checked_at).toBeTruthy();
    expect(seen).toHaveLength(1);
  });
});

describe("ZeroBounce v2 verifier", () => {
  const verify = (status: string) =>
    new ZeroBounceEmailVerifier(ZEROBOUNCE_KEY, reply((url) => {
      expect(url).toContain("/validate?");
      expect(url).toContain("email=cto%40nova-vault.example");
      return { status: 200, body: { status, address: "cto@nova-vault.example" } };
    })).verifyEmail("cto@nova-vault.example");

  it("maps valid, catch-all HOLD, and drop statuses", async () => {
    expect((await verify("valid")).status).toBe("valid");
    expect((await verify("catch-all")).status).toBe("catch_all");
    expect((await verify("spamtrap")).status).toBe("invalid");
    expect((await verify("abuse")).status).toBe("invalid");
    expect((await verify("do_not_mail")).status).toBe("invalid");
    expect((await verify("unknown")).status).toBe("unknown");
  });

  it("handles error JSON without leaking the key", async () => {
    const verifier = new ZeroBounceEmailVerifier(
      ZEROBOUNCE_KEY,
      reply(() => ({ status: 200, body: { error: `Invalid API Key ${ZEROBOUNCE_KEY}` } })),
    );
    await expect(verifier.verifyEmail("cto@nova-vault.example")).rejects.toThrow(/Invalid API Key/);
    await expect(verifier.verifyEmail("cto@nova-vault.example")).rejects.not.toThrow(ZEROBOUNCE_KEY);
    try {
      await verifier.verifyEmail("cto@nova-vault.example");
    } catch (error) {
      expect(String(error)).not.toContain(ZEROBOUNCE_KEY);
      expect(JSON.stringify(error)).not.toContain(ZEROBOUNCE_KEY);
    }
  });
});

describe("selection, health and secret redaction", () => {
  it("chooses ZeroBounce over Hunter verifier when both keys are set", () => {
    const env = { EXA_API_KEY: "exa-test-key", HUNTER_API_KEY: HUNTER_KEY, ZEROBOUNCE_API_KEY: ZEROBOUNCE_KEY };
    expect(selectVerifierName(loadEnrichmentConfig(env))).toBe("zerobounce");
    const live = getEnrichmentProviders(env);
    expect(live.verifier.name).toBe("zerobounce");
    expect(live.finders.map((f) => f.name)).toEqual(["hunter"]);
    expect(live.dryRun).toBe(false);
  });

  it("uses Hunter verifier only when ZeroBounce is unset", () => {
    const env = { EXA_API_KEY: "exa-test-key", HUNTER_API_KEY: HUNTER_KEY };
    expect(getEnrichmentProviders(env).verifier.name).toBe("hunter-verifier");
  });

  it("never writes Hunter or ZeroBounce keys into logs or errors", async () => {
    const acc = account();
    const fetcher = reply((url) => {
      if (url.includes("/email-finder")) return { status: 200, body: { data: { email: "alice@nova-vault.example" }, echoed: HUNTER_KEY } };
      if (url.includes("/validate")) return { status: 200, body: { status: "catch-all", api_key: ZEROBOUNCE_KEY } };
      return { status: 404, body: { errors: [{ id: "not_found" }] } };
    });
    const providers: EnrichmentProviders = {
      people: new MockPeopleProvider([
        { name: "Alice Smith", title: "CTO", profile_url: null, source_url: "https://nova-vault.example/team", checked_at: "2026-12-29T00:00:00.000Z" },
      ]),
      finders: [new HunterEmailFinder(HUNTER_KEY, fetcher)],
      verifier: new ZeroBounceEmailVerifier(ZEROBOUNCE_KEY, fetcher),
      secrets: [HUNTER_KEY, ZEROBOUNCE_KEY],
      dryRun: false,
    };
    const report = await enrichAccountContacts(acc.id, { repo, providers, caps, actor: "test" });
    expect(report.people[0].person.emailVerificationStatus).toBe("catch_all");
    expect(report.people[0].contactability.status).toBe("HOLD");
    const dumped = dumpLogs();
    expect(dumped).not.toContain(HUNTER_KEY);
    expect(dumped).not.toContain(ZEROBOUNCE_KEY);
    expect(dumped).not.toContain("api_key=");
  });

  it("exposes Hunter and ZeroBounce as booleans on / health without key values", () => {
    const health = checkHealth({
      repo,
      env: { EXA_API_KEY: "exa-test-key", HUNTER_API_KEY: HUNTER_KEY, ZEROBOUNCE_API_KEY: ZEROBOUNCE_KEY },
    });
    expect(health.integrations).toMatchObject({ exaConfigured: true, hunterConfigured: true, zerobounceConfigured: true });
    expect(JSON.stringify(health)).not.toContain(HUNTER_KEY);
    expect(JSON.stringify(health)).not.toContain(ZEROBOUNCE_KEY);
  });
});

describe("Hunter verifier mapping", () => {
  it("maps accept_all to catch_all and HTTP 202 to unknown", async () => {
    const accept = await new HunterEmailVerifier(HUNTER_KEY, reply(() => ({ status: 200, body: { data: { status: "accept_all" } } }))).verifyEmail("a@b.example");
    expect(accept.status).toBe("catch_all");
    const pending = await new HunterEmailVerifier(HUNTER_KEY, reply(() => ({ status: 202, body: { data: { status: null } } }))).verifyEmail("a@b.example");
    expect(pending.status).toBe("unknown");
  });
});
