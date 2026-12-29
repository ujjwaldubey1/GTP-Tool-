import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Repository, Store } from "../src/lib/db";
import { runDiscovery, runSignalLookup, traceOne, type RunDeps } from "../src/lib/discovery/runs";
import { getProviders, loadProviderConfig } from "../src/lib/providers";
import { DISCOVERY_SCHEMA, SIGNAL_SCHEMA, type ExaSearchClient } from "../src/lib/providers/exa";
import { createFixtureClient, exaResponse, FIXTURE_NOW } from "../src/lib/providers/fixtures";
import { buildWhyNow, scoreSignal, timingScore } from "../src/lib/scoring/signals";
import { ctx, exampleAccount, memoryStore } from "./helpers";

const KEY = "test-exa-key-123456";
let store: Store;
let repo: Repository;

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
});
afterEach(() => store.close());

function setup(search: ExaSearchClient["search"], env: Record<string, string> = {}) {
  const config = loadProviderConfig({ EXA_API_KEY: KEY, ...env });
  const spy = vi.fn(search);
  const deps: RunDeps = {
    repo,
    providers: getProviders(config, { exaClient: { search: spy } }),
    caps: config.caps,
    actor: "test",
    now: FIXTURE_NOW,
  };
  return { deps, spy };
}

function addAccount(domain: string): Account {
  return repo.createAccount({ ...exampleAccount, name: domain, website: domain }, ctx).record!;
}

const candidate = (website: string) => ({
  name: website,
  website,
  segment: "web3",
  source_url: "https://news.example/roundup",
  source_date: "2026-12-20",
  icp_fit_score: 80,
  icp_fit_reasoning: "Ships Solidity contracts.",
});

const mainnet = {
  signal_type: "launch_or_funding",
  description: "Nova Vault announced mainnet",
  source_url: "https://blog.nova-vault.example/mainnet",
  signal_date: "2026-12-22",
  evidence_kind: "first_hand",
};

describe("example 1: discovery skips suppressed domains", () => {
  it("saves two accounts and logs the suppressed one", async () => {
    repo.addSuppression({ type: "domain", value: "suppressed-dex.example", reason: "competitor", addedBy: "Ujjwal" }, ctx);
    const { deps, spy } = setup(async () =>
      exaResponse({ accounts: [candidate("HTTPS://WWW.Alpha.example/app"), candidate("suppressed-dex.example"), candidate("beta.example/")] }),
    );
    const result = await runDiscovery(deps, "DeFi protocols launching mainnet Solidity 2026");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.run).toMatchObject({ status: "completed", createdCount: 2, suppressedCount: 1 });
    expect(repo.listAccounts().map((a) => a.domain).sort()).toEqual(["alpha.example", "beta.example"]);
    expect(repo.getAccountByDomain("alpha.example")).toMatchObject({ icpFitScore: 80, icpFitReasoning: "Ships Solidity contracts." });
    const [suppressed] = repo.listEvents({ outcome: "suppressed" });
    expect(suppressed.details.domain).toBe("suppressed-dex.example");

    const logs = repo.listRawLogs({ runId: result.run.id });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ provider: "exa", endpoint: "POST /search", operation: "discover_accounts", httpStatus: 200 });
  });

  it("does not duplicate accounts on a rerun", async () => {
    const { deps } = setup(async () => exaResponse({ accounts: [candidate("alpha.example")] }));
    await runDiscovery(deps, "DeFi protocols launching mainnet Solidity 2026");
    const again = await runDiscovery(deps, "DeFi protocols launching mainnet Solidity 2026");
    expect(again.run).toMatchObject({ createdCount: 0, duplicateCount: 1 });
    expect(repo.listAccounts()).toHaveLength(1);
  });

  it("rejects queries outside 4-8 keywords without calling Exa", async () => {
    const { deps, spy } = setup(async () => exaResponse({ accounts: [] }));
    const result = await runDiscovery(deps, "defi protocols");
    expect(result.discovery.status).toBe("rejected");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("example 2: signal validation and scoring", () => {
  it("keeps the linked signal and rejects the unlinked one", async () => {
    const account = addAccount("nova-vault.example");
    const { deps } = setup(async () =>
      exaResponse({ signals: [mainnet, { signal_type: "security_hiring", description: "Hiring", signal_date: "2026-12-21" }] }),
    );
    const result = await runSignalLookup(deps, [account]);
    const [a, b] = result.lookups[0].report.items;

    expect(a.outcome).toBe("created");
    expect(a.record!.totalScore).toBeGreaterThan(0);
    expect(a.record!.totalScore).toBeLessThanOrEqual(100);
    expect(a.record!.whyNow).toMatch(/^Why now: /);
    expect(a.record!.whyNow).toContain("2026-12-22");
    expect(a.record!.whyNow).toContain(mainnet.source_url);

    expect(b).toMatchObject({ outcome: "rejected", reason: "no link, no signal" });
    expect(repo.listSignals()).toHaveLength(1);
    expect(repo.listEvents({ outcome: "rejected" })[0].details.reason).toBe("no link, no signal");
  });

  it("never calls Exa for a suppressed account", async () => {
    const account = addAccount("nova-vault.example");
    repo.addSuppression({ type: "domain", value: "nova-vault.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    const { deps, spy } = setup(async () => exaResponse({ signals: [mainnet] }));
    const result = await runSignalLookup(deps, [account]);
    expect(result.lookups[0].report.status).toBe("suppressed");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("example 3: signal idempotency", () => {
  it("keeps the original signal on a second lookup", async () => {
    const account = addAccount("nova-vault.example");
    let calls = 0;
    const { deps } = setup(async () =>
      exaResponse({ signals: [calls++ === 0 ? mainnet : { ...mainnet, description: "Changed", signal_date: "2026-12-23" }] }),
    );
    await runSignalLookup(deps, [account]);
    const [original] = repo.listSignals();
    const second = await runSignalLookup(deps, [account]);

    expect(second.run).toMatchObject({ createdCount: 0, duplicateCount: 1 });
    expect(repo.listSignals()).toEqual([original]);
    expect(repo.listEvents({ outcome: "duplicate", runId: second.run.id })).toHaveLength(1);
  });
});

describe("example 4: call cap", () => {
  it("stops after MAX_EXA_CALLS_PER_RUN calls", async () => {
    const accounts = ["a", "b", "c", "d", "e"].map((n) => addAccount(`${n}-chain.example`));
    const { deps, spy } = setup(async () => exaResponse({ signals: [] }), { MAX_EXA_CALLS_PER_RUN: "2" });
    const result = await runSignalLookup(deps, accounts);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(result.skipped).toEqual(["c-chain.example", "d-chain.example", "e-chain.example"]);
    expect(result.callsRemaining).toBe(0);
    const caps = repo.listAllEvents().filter((e) => e.action === "cap_reached");
    expect(caps).toHaveLength(1);
    expect(caps[0].details).toMatchObject({ cap: "MAX_EXA_CALLS_PER_RUN", limit: 2, used: 2 });
  });

  it("limits discovered accounts", async () => {
    const { deps } = setup(async () => exaResponse({ accounts: ["a", "b", "c"].map((n) => candidate(`${n}.example`)) }), {
      MAX_ACCOUNTS_PER_DISCOVERY: "2",
    });
    await runDiscovery(deps, "DeFi protocols launching mainnet Solidity 2026");
    expect(repo.listAccounts()).toHaveLength(2);
    expect(repo.listAllEvents().some((e) => e.action === "cap_reached" && e.details.limit === 2)).toBe(true);
  });

  it("falls back to safe caps", () => {
    expect(loadProviderConfig({}).caps).toEqual({ maxCallsPerRun: 10, maxAccountsPerDiscovery: 15 });
    expect(loadProviderConfig({ MAX_EXA_CALLS_PER_RUN: "-3" }).caps.maxCallsPerRun).toBe(10);
    expect(loadProviderConfig({ MAX_EXA_CALLS_PER_RUN: "9999" }).caps.maxCallsPerRun).toBe(50);
  });
});

describe("example 5: provider failures", () => {
  it.each([
    ["429", Object.assign(new Error(`rate limited for key ${KEY}`), { statusCode: 429 }), 429],
    ["timeout", new Error("network timeout"), null],
  ])("handles %s without losing earlier rows", async (_name, error, status) => {
    const good = addAccount("nova-vault.example");
    const flaky = addAccount("flaky-chain.example");
    const { deps } = setup(async (query) => {
      if (query.includes("flaky-chain.example")) throw error;
      return exaResponse({ signals: [mainnet] });
    });
    const result = await runSignalLookup(deps, [good, flaky]);

    expect(result.lookups.map((l) => l.report.status)).toEqual(["ok", "failed"]);
    expect(repo.listSignals(good.id)).toHaveLength(1);
    const failures = repo.listEvents({ outcome: "failed" });
    expect(failures).toHaveLength(1);
    expect(failures[0].details.target).toBe("flaky-chain.example");
    const [log] = repo.listRawLogs({ queryOrDomain: "flaky-chain.example" });
    expect(log.httpStatus).toBe(status);
    expect(JSON.stringify([repo.listAllEvents(), repo.listRawLogs()])).not.toContain(KEY);
  });

  it("records a malformed response as a failure", async () => {
    const account = addAccount("nova-vault.example");
    const { deps } = setup(async () => ({ requestId: "x", results: [] }));
    const result = await runSignalLookup(deps, [account]);
    expect(result.run.status).toBe("failed");
    expect(repo.listRawLogs()).toHaveLength(1);
  });
});

describe("trace one", () => {
  it("discovers and traces a single domain", async () => {
    const { deps, spy } = setup(createFixtureClient().search);
    const result = await traceOne(deps, "nova-vault.example");
    expect(spy).toHaveBeenCalledTimes(2);
    expect(result.account?.domain).toBe("nova-vault.example");
    expect(result.signals?.items.map((i) => i.outcome)).toEqual(["created", "created", "rejected"]);
  });

  it("stops before any call when suppressed", async () => {
    repo.addSuppression({ type: "domain", value: "nova-vault.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    const { deps, spy } = setup(createFixtureClient().search);
    const result = await traceOne(deps, "nova-vault.example");
    expect(spy).not.toHaveBeenCalled();
    expect(result.stoppedReason).toContain("suppressed");
  });
});

describe("scoring", () => {
  const base = {
    accountDomain: "nova-vault.example",
    icpFitScore: 100,
    signalType: "contract_deployment" as const,
    signalDate: "2026-12-28",
    sourceUrl: "https://nova-vault.example/blog",
    evidenceKind: "first_hand" as const,
    otherSignalCount: 3,
    now: FIXTURE_NOW,
  };

  it("is deterministic and bounded", () => {
    expect(scoreSignal(base)).toEqual({ fit: 40, timing: 25, strength: 20, source: 15, total: 100 });
    expect(scoreSignal(base)).toEqual(scoreSignal(base));
  });

  it("prefers newer and first-hand evidence", () => {
    expect(timingScore("2026-12-25", FIXTURE_NOW)).toBeGreaterThan(timingScore("2026-10-01", FIXTURE_NOW));
    expect(scoreSignal({ ...base, evidenceKind: "inferred" }).strength).toBeLessThan(scoreSignal(base).strength);
    expect(scoreSignal({ ...base, otherSignalCount: 0 }).strength).toBeLessThan(scoreSignal(base).strength);
  });

  it("builds Why now from the signal only", () => {
    expect(buildWhyNow({ description: "Launched testnet.", signalDate: "2026-12-20", sourceUrl: "https://a.example/x" })).toBe(
      "Why now: Launched testnet (2026-12-20, https://a.example/x).",
    );
  });

  it("keeps Exa output schemas within 10 properties", () => {
    for (const schema of [DISCOVERY_SCHEMA, SIGNAL_SCHEMA]) {
      const [list] = Object.values(schema.properties) as { items: { properties: object } }[];
      expect(1 + Object.keys(list.items.properties).length).toBeLessThanOrEqual(10);
    }
  });
});
