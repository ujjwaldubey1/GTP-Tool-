import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Repository, Store } from "../src/lib/db";
import { importAccountsCsv } from "../src/lib/import/accounts-csv";
import { ctx, exampleAccount, HEADER, memoryStore } from "./helpers";

let store: Store;
let repo: Repository;

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
});
afterEach(() => store.close());

describe("example 1: normalize and dedupe", () => {
  it("creates once and logs the duplicate without changing the source", () => {
    const first = repo.createAccount(exampleAccount, ctx);
    expect(first.outcome).toBe("created");
    expect(first.record?.domain).toBe("example-protocol.example");
    expect(repo.listEvents({ outcome: "created" })).toHaveLength(1);

    const second = repo.createAccount(
      { ...exampleAccount, website: "example-protocol.example/", sourceUrl: "https://other.example/post" },
      ctx,
    );
    expect(second.outcome).toBe("duplicate");
    const accounts = repo.listAccounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].sourceUrl).toBe("https://news.example/launch");
    const [dup] = repo.listEvents({ outcome: "duplicate" });
    expect(dup.entityId).toBe(accounts[0].id);
  });
});

describe("example 2: no link, no signal", () => {
  it("rejects a signal without source_url", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    const result = repo.createSignal(
      { accountId: account.id, signalType: "launch", description: "Launching mainnet soon", signalDate: "2026-12-20" },
      ctx,
    );
    expect(result.outcome).toBe("rejected");
    expect(result.reason).toBe("no link, no signal");
    expect(repo.listSignals()).toHaveLength(0);
    expect(repo.listEvents({ outcome: "rejected" })).toHaveLength(1);
  });

  it("rejects invalid signal URLs and dates", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    const base = { accountId: account.id, signalType: "launch", description: "x" };
    for (const evidence of [
      { sourceUrl: "ftp://news.example/a", signalDate: "2026-12-20" },
      { sourceUrl: "https://news.example/a", signalDate: "2026-02-30" },
      { sourceUrl: "https://news.example/a" },
    ]) {
      expect(repo.createSignal({ ...base, ...evidence }, ctx).reason).toBe("no link, no signal");
    }
    expect(repo.listSignals()).toHaveLength(0);
  });
});

describe("example 3: suppression first", () => {
  it("suppresses a new import and keeps it out of the queue", () => {
    const entry = repo.addSuppression(
      { type: "domain", value: "example-protocol.example", reason: "opt-out", addedBy: "Ujjwal" },
      { actor: "Ujjwal" },
    );
    expect(entry.outcome).toBe("created");
    const result = repo.createAccount(exampleAccount, ctx);
    expect(result.outcome).toBe("suppressed");
    expect(repo.listAccounts()).toHaveLength(0);
    expect(repo.listProcessingQueue()).toHaveLength(0);
  });

  it("checks suppression before validation", () => {
    repo.addSuppression({ type: "domain", value: "example-protocol.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    const result = repo.createAccount({ ...exampleAccount, name: "", sourceUrl: "bad" }, ctx);
    expect(result.outcome).toBe("suppressed");
  });

  it("removes an existing account from the queue once suppressed", () => {
    repo.createAccount(exampleAccount, ctx);
    expect(repo.listProcessingQueue()).toHaveLength(1);
    repo.addSuppression({ type: "domain", value: "example-protocol.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    expect(repo.createAccount(exampleAccount, ctx).outcome).toBe("suppressed");
    expect(repo.listProcessingQueue()).toHaveLength(0);
  });
});

describe("example 4: bad CSV rows", () => {
  it("rejects the bad row and still creates the valid one", () => {
    const csv = [
      HEADER,
      "Broken,not a domain,web3,https://news.example/a,2026-12-20",
      "Good Co,good.example,saas,https://news.example/b,2026-12-20",
    ].join("\n");
    const report = importAccountsCsv(repo, csv, { actor: "test" });
    expect(report.rows[0]).toMatchObject({ row: 2, outcome: "rejected", reason: "invalid domain" });
    expect(report.rows[1]).toMatchObject({ row: 3, outcome: "created" });
    expect(report.run).toMatchObject({ status: "completed", createdCount: 1, rejectedCount: 1 });
    expect(repo.listRuns()[0]).toMatchObject({ createdCount: 1, rejectedCount: 1 });
  });
});

describe("example 5: email verification", () => {
  it("keeps catch_all and holds contact", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    const person = repo.createPerson(
      {
        accountId: account.id,
        name: "Ada Example",
        email: "Ada@Example-Protocol.example",
        emailVerificationStatus: "catch_all",
        sourceUrl: "https://example-protocol.example/team",
      },
      ctx,
    ).record!;
    expect(person.email).toBe("ada@example-protocol.example");
    expect(person.emailVerificationStatus).toBe("catch_all");
    expect(repo.checkContactability(person.id).decision).toBe("HOLD");

    const signal = repo.createSignal(
      { accountId: account.id, signalType: "launch", description: "Launch", sourceUrl: "https://news.example/l", signalDate: "2026-12-20" },
      ctx,
    ).record!;
    const opp = repo.createOpportunity({ personId: person.id, signalId: signal.id, sourceUrl: signal.sourceUrl }, ctx);
    expect(opp.outcome).toBe("held");
    expect(repo.listQueuedOpportunities()).toHaveLength(0);
  });

  it("stores a missing email as NULL", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    const person = repo.createPerson(
      { accountId: account.id, name: "Grace Example", email: "", sourceUrl: "https://example-protocol.example/team" },
      ctx,
    ).record!;
    expect(person.email).toBeNull();
    expect(person.emailVerificationStatus).toBe("unchecked");
    expect(repo.checkContactability(person.id).decision).toBe("HOLD");
  });
});
