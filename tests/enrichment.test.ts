import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Account, Repository, Store } from "../src/lib/db";
import { computeBounceHealth, getBounceHealth } from "../src/lib/enrichment/bounce-health";
import { enrichAccountContacts, getContactability, isSharedInbox } from "../src/lib/enrichment/waterfall";
import { HunterEmailFinder, MockEmailFinder, ProspeoEmailFinder } from "../src/lib/providers/email-finders";
import { MillionVerifierProvider, MockEmailVerifier } from "../src/lib/providers/email-verifiers";
import { enrichmentReadiness, getEnrichmentProviders, getFixtureEnrichmentProviders, loadEnrichmentConfig } from "../src/lib/providers/enrichment";
import type { DiscoveredPerson, EnrichmentProviders } from "../src/lib/providers/enrichment-types";
import { ExaPeopleProvider, MockPeopleProvider } from "../src/lib/providers/exa-people";
import { exaResponse } from "../src/lib/providers/fixtures";
import type { FetchLike } from "../src/lib/providers/http";
import { ctx, exampleAccount, memoryStore } from "./helpers";

let store: Store;
let repo: Repository;
beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
});
afterEach(() => store.close());

const caps = loadEnrichmentConfig({}).caps;

function account(domain = "nova-vault.example", qualify = true): Account {
  const a = repo.createAccount({ ...exampleAccount, name: domain, website: domain }, ctx).record!;
  return qualify ? repo.updateAccount({ id: a.id, status: "qualified" }, ctx).record! : a;
}

const person = (name: string, title = "CTO"): DiscoveredPerson => ({
  name,
  title,
  profile_url: `https://profiles.example/${name.toLowerCase()}`,
  source_url: "https://nova-vault.example/team",
  checked_at: "2026-12-29T00:00:00.000Z",
});

function providers(finders: EnrichmentProviders["finders"], verifier: EnrichmentProviders["verifier"], people = [person("Alice")]): EnrichmentProviders {
  return { people: new MockPeopleProvider(people), finders, verifier, secrets: [], dryRun: true };
}

const run = (a: Account, p: EnrichmentProviders, extra = {}) => enrichAccountContacts(a.id, { repo, providers: p, caps, actor: "test", ...extra });
const trail = (r: Awaited<ReturnType<typeof run>>, i = 0) => r.people[i].trail.map((t) => [t.providerName, t.status, t.verdict]);

describe("example 1: first provider hit", () => {
  it("stops at ProviderA and marks the person ELIGIBLE", async () => {
    const a = new MockEmailFinder("ProviderA", "alice@nova-vault.example");
    const b = new MockEmailFinder("ProviderB", "other@nova-vault.example");
    const r = await run(account(), providers([a, b], new MockEmailVerifier("valid")));
    expect(b.calls).toHaveLength(0);
    expect(r.people[0].person).toMatchObject({ email: "alice@nova-vault.example", emailVerificationStatus: "valid", emailSource: "ProviderA" });
    expect(r.people[0].person.verifiedAt).toBeTruthy();
    expect(r.people[0].contactability.status).toBe("ELIGIBLE");
    expect(trail(r)).toEqual([["ProviderA", "hit", null], ["mock-verifier", "hit", "valid"]]);
    expect(repo.listAttempts({ personId: r.people[0].person.id })[1].rawResponse).toMatchObject({ result: "valid" });
  });

  it("skips already valid people on a rerun", async () => {
    const acc = account();
    const a = new MockEmailFinder("ProviderA", "alice@nova-vault.example");
    const v = new MockEmailVerifier("valid");
    await run(acc, providers([a], v));
    const again = await run(acc, providers([a], v));
    expect(a.calls).toHaveLength(1);
    expect(v.calls).toHaveLength(1);
    expect(repo.listPeople()).toHaveLength(1);
    expect(again.people[0].outcome).toBe("skipped");
  });
});

describe("example 2: fallback and catch_all", () => {
  it("falls through to ProviderB and holds catch_all", async () => {
    const a = new MockEmailFinder("ProviderA", null);
    const b = new MockEmailFinder("ProviderB", "bob@nova-vault.example");
    const r = await run(account(), providers([a, b], new MockEmailVerifier("catch_all"), [person("Bob")]));
    expect(trail(r)).toEqual([["ProviderA", "miss", null], ["ProviderB", "hit", null], ["mock-verifier", "hit", "catch_all"]]);
    expect(r.people[0].person.emailVerificationStatus).toBe("catch_all");
    expect(r.people[0].contactability.status).toBe("HOLD");
    expect(repo.checkContactability(r.people[0].person.id).decision).toBe("HOLD");
  });

  it("falls through on a finder error without leaking secrets", async () => {
    const a = new MockEmailFinder("ProviderA", new Error("bad key secret-1234"));
    const b = new MockEmailFinder("ProviderB", "bob@nova-vault.example");
    const r = await run(account(), { ...providers([a, b], new MockEmailVerifier("valid")), secrets: ["secret-1234"] });
    expect(trail(r)[0]).toEqual(["ProviderA", "error", null]);
    expect(JSON.stringify([repo.listAttempts(), repo.listAllEvents()])).not.toContain("secret-1234");
  });
});

describe("example 3: shared inbox", () => {
  it("skips hello@ and leaves the email blank", async () => {
    const a = new MockEmailFinder("ProviderA", "hello@nova-vault.example");
    const b = new MockEmailFinder("ProviderB", null);
    const v = new MockEmailVerifier("valid");
    const r = await run(account(), providers([a, b], v, [person("Bob")]));
    expect(trail(r)).toEqual([["ProviderA", "skipped", null], ["ProviderB", "miss", null]]);
    expect(v.calls).toHaveLength(0);
    expect(r.people[0].person).toMatchObject({ email: null, emailVerificationStatus: "unchecked" });
    expect(r.people[0].contactability.status).toBe("NOT_READY");
  });

  it.each(["info", "hello", "support", "admin", "contact", "sales", "security", "team", "hi", "noreply"])("flags %s@", (local) => {
    expect(isSharedInbox(`${local}@x.example`)).toBe(true);
  });
});

describe("example 4: invalid email", () => {
  it("drops the email and keeps the account and person", async () => {
    const acc = account();
    const r = await run(acc, providers([new MockEmailFinder("ProviderA", "old-cto@nova-vault.example")], new MockEmailVerifier("invalid")));
    const p = repo.getPerson(r.people[0].person.id)!;
    expect(p).toMatchObject({ email: null, droppedEmail: "old-cto@nova-vault.example" });
    expect(r.people[0].contactability.status).toBe("DROP_EMAIL");
    expect(repo.getAccount(acc.id)).not.toBeNull();
    expect(repo.listAllEvents().some((e) => String(e.details.reason).startsWith("DROP_EMAIL"))).toBe(true);
  });
});

describe("example 5: suppression and caps", () => {
  it("makes no calls for a suppressed domain", async () => {
    const acc = account("suppressed-dex.example");
    repo.addSuppression({ type: "domain", value: "suppressed-dex.example", reason: "competitor", addedBy: "Ujjwal" }, ctx);
    const f = new MockEmailFinder("ProviderA", "x@suppressed-dex.example");
    const v = new MockEmailVerifier("valid");
    const p = providers([f], v);
    const r = await run(acc, p);
    expect(r.status).toBe("suppressed");
    expect((p.people as MockPeopleProvider).calls + f.calls.length + v.calls.length).toBe(0);
    expect(repo.listEvents({ outcome: "suppressed" })).toHaveLength(1);
  });

  it("stops at MAX_ENRICHMENTS_PER_RUN", async () => {
    const f = new MockEmailFinder("ProviderA", { Alice: "alice@nova-vault.example", Bob: "bob@nova-vault.example" });
    const v = new MockEmailVerifier("valid");
    const limited = loadEnrichmentConfig({ MAX_ENRICHMENTS_PER_RUN: "1" }).caps;
    const r = await run(account(), providers([f], v, [person("Alice"), person("Bob")]), { caps: limited });
    expect(f.calls).toHaveLength(1);
    expect(v.calls).toHaveLength(1);
    expect(r.people[1].outcome).toBe("cap_reached");
    expect(repo.listAllEvents().find((e) => e.action === "cap_reached")?.details).toMatchObject({ limit: 1, used: 1 });
  });

  it("does not verify a suppressed email", async () => {
    repo.addSuppression({ type: "email", value: "alice@nova-vault.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    const b = new MockEmailFinder("ProviderB", "a2@nova-vault.example");
    const v = new MockEmailVerifier("valid");
    const r = await run(account(), providers([new MockEmailFinder("ProviderA", "alice@nova-vault.example"), b], v));
    expect(r.people[0].outcome).toBe("suppressed");
    expect(b.calls.length + v.calls.length).toBe(0);
  });

  it("limits people per account", async () => {
    const many = ["A", "B", "C", "D"].map((n) => person(n));
    const r = await run(account(), providers([new MockEmailFinder("P", null)], new MockEmailVerifier("valid"), many));
    expect(r.people).toHaveLength(3);
    expect(repo.listAllEvents().some((e) => e.details.cap === "MAX_PEOPLE_PER_ACCOUNT")).toBe(true);
  });
});

describe("other rules", () => {
  it("requires qualification unless the operator selected the account", async () => {
    const acc = account("nova-vault.example", false);
    const p = providers([new MockEmailFinder("P", null)], new MockEmailVerifier("valid"));
    expect((await run(acc, p)).status).toBe("rejected");
    expect((await run(acc, p, { operatorSelected: true })).status).toBe("ok");
  });

  it("rejects people without a source URL", async () => {
    const r = await run(account(), providers([new MockEmailFinder("P", null)], new MockEmailVerifier("valid"), [{ ...person("X"), source_url: null }]));
    expect(r.rejectedPeople).toHaveLength(1);
    expect(repo.listPeople()).toHaveLength(0);
  });

  it("does not store an unverified email when the verifier fails", async () => {
    const r = await run(account(), providers([new MockEmailFinder("P", "alice@nova-vault.example")], new MockEmailVerifier(new Error("down"))));
    expect(r.people[0].person.email).toBeNull();
    expect(r.people[0].outcome).toBe("error");
  });

  it("refreshes role evidence on a rerun without duplicating the person", async () => {
    const acc = account();
    const p = (extra: Partial<DiscoveredPerson>) => providers([new MockEmailFinder("P", null)], new MockEmailVerifier("valid"), [{ ...person("Alice"), ...extra }]);
    await run(acc, p({}));
    expect(repo.listPeople()[0].checkedAt).toBe("2026-12-29T00:00:00.000Z");
    await run(acc, p({ checked_at: "2026-12-30T00:00:00.000Z", profile_url: "https://other.example/alice", source_url: "https://nova-vault.example/about" }));
    expect(repo.listPeople()).toHaveLength(1);
    expect(repo.listPeople()[0]).toMatchObject({ checkedAt: "2026-12-30T00:00:00.000Z", sourceUrl: "https://nova-vault.example/about" });
  });

  it("verifies a stored unchecked email without calling finders", async () => {
    const acc = account();
    repo.createPerson({ accountId: acc.id, name: "Alice", email: "alice@nova-vault.example", sourceUrl: "https://nova-vault.example/team" }, ctx);
    const f = new MockEmailFinder("P", null);
    const r = await run(acc, providers([f], new MockEmailVerifier("valid")));
    expect(f.calls).toHaveLength(0);
    expect(r.people[0].contactability.status).toBe("ELIGIBLE");
  });

  it("maps every verification state", () => {
    const s = (emailVerificationStatus: Parameters<typeof getContactability>[0]["emailVerificationStatus"]) =>
      getContactability({ email: "a@b.example", emailVerificationStatus }).status;
    expect([s("valid"), s("catch_all"), s("invalid"), s("unknown"), s("unchecked")]).toEqual(["ELIGIBLE", "HOLD", "DROP_EMAIL", "HOLD", "NOT_READY"]);
  });

  it("flags bounce rates at 2%", async () => {
    await run(account(), getFixtureEnrichmentProviders());
    expect(getBounceHealth(repo)).toMatchObject({ verified: 2, valid: 1, catchAll: 1, warning: false });
    expect(computeBounceHealth({ verdicts: {}, retained: [], sent: 100, bounced: 2 }).warning).toBe(true);
    expect(computeBounceHealth({ verdicts: {}, retained: [], sent: 100, bounced: 1 }).warning).toBe(false);
  });
});

describe("adapters", () => {
  const reply = (status: number, body: unknown, seen: { url: string; init?: RequestInit }[] = []): FetchLike =>
    async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    };
  const who = { name: "Alice Smith", title: "CTO", profileUrl: null };

  it("reads Prospeo hits and misses", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const hit = await new ProspeoEmailFinder("k", reply(200, { error: false, person: { email: { revealed: true, email: "alice@nova-vault.example" } } }, seen)).findEmail(who, "nova-vault.example");
    expect(hit.email).toBe("alice@nova-vault.example");
    expect(JSON.parse(String(seen[0].init?.body)).enrich_mobile).toBe(false);
    expect((await new ProspeoEmailFinder("k", reply(400, { error: true, error_code: "NO_MATCH" })).findEmail(who, "x.example")).email).toBeNull();
    await expect(new ProspeoEmailFinder("k", reply(400, { error: true, error_code: "INVALID_API_KEY" })).findEmail(who, "x.example")).rejects.toThrow("INVALID_API_KEY");
  });

  it("reads Hunter hits and opt-outs", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    expect((await new HunterEmailFinder("hkey", reply(200, { data: { email: "alice@nova-vault.example" } }, seen)).findEmail(who, "nova-vault.example")).email).toBe("alice@nova-vault.example");
    expect(seen[0].url).not.toContain("hkey");
    expect((await new HunterEmailFinder("k", reply(451, { errors: [{ id: "claimed_email" }] })).findEmail(who, "x.example")).optedOut).toBe(true);
  });

  it("maps MillionVerifier results", async () => {
    const check = async (result: string) => (await new MillionVerifierProvider("k", reply(200, { result, error: "" })).verifyEmail("a@b.example")).status;
    expect([await check("ok"), await check("catch_all"), await check("invalid"), await check("unknown"), await check("weird")]).toEqual(["valid", "catch_all", "invalid", "unknown", "unknown"]);
    await expect(new MillionVerifierProvider("k", reply(200, { result: "error", error: "Insufficient credits" })).verifyEmail("a@b.example")).rejects.toThrow();
  });

  it("parses Exa people", async () => {
    const exa = new ExaPeopleProvider({ search: async () => exaResponse({ people: [{ name: "Alice", title: "CTO", profile_url: "", source_url: "https://nova-vault.example/team" }] }) });
    const { people } = await exa.findPeople({ id: 1, name: "Nova", domain: "nova-vault.example" }, { maxPeople: 3 });
    expect(people[0]).toMatchObject({ name: "Alice", profile_url: null, source_url: "https://nova-vault.example/team" });
  });

  it("orders finders from config", () => {
    expect(enrichmentReadiness(loadEnrichmentConfig({}), "x").missing).toEqual(["PROSPEO_API_KEY or HUNTER_API_KEY", "MILLIONVERIFIER_API_KEY"]);
    const live = getEnrichmentProviders({ EXA_API_KEY: "e", PROSPEO_API_KEY: "p", HUNTER_API_KEY: "h", MILLIONVERIFIER_API_KEY: "m", EMAIL_FINDER_ORDER: "hunter,prospeo" });
    expect(live.finders.map((f) => f.name)).toEqual(["hunter", "prospeo"]);
  });
});
