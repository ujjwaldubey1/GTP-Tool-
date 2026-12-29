import { sql, type SQL } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "../src/lib/csv";
import { openConnection, type Connection } from "../src/lib/db/client";
import { createRepository, type Repository } from "../src/lib/db/repository";
import { seedDemo } from "../src/lib/demo";
import { normalizeDate, normalizeDomain, normalizeUrl } from "../src/lib/domain/normalize";
import { importAccountsCsv } from "../src/lib/import/accounts-csv";
import { ctx, exampleAccount, HEADER } from "./helpers";

let connection: Connection;
let repo: Repository;
beforeEach(() => {
  connection = openConnection(":memory:");
  connection.migrate();
  repo = createRepository(connection);
});
afterEach(() => connection.close());

function raw(query: SQL) {
  return () => {
    try {
      connection.db.run(query);
    } catch (error) {
      throw (error as Error).cause ?? error;
    }
  };
}

describe("normalization", () => {
  it.each([
    ["https://www.acme.example/", "acme.example"],
    ["docs.acme.example/path", "docs.acme.example"],
    ["WWW.App.Acme.example", "app.acme.example"],
    ["acme.example.", "acme.example"],
    ["not a domain", null],
    ["localhost", null],
    ["192.168.0.1", null],
    ["ftp://acme.example", null],
    ["user@acme.example", null],
    ["acme.example:8080", null],
  ])("domain %s -> %s", (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it("canonicalizes URLs and rejects secrets", () => {
    expect(normalizeUrl("HTTPS://News.Example/a/#top")).toBe("https://news.example/a");
    expect(normalizeUrl("https://news.example/a?api_key=abc")).toBeNull();
    expect(normalizeUrl("https://u:p@news.example/")).toBeNull();
  });

  it("validates dates", () => {
    const now = new Date("2026-12-29T00:00:00Z");
    expect(normalizeDate("2026-12-20", now)).toBe("2026-12-20");
    expect(normalizeDate("2026-12-20T23:30:00-02:00", now)).toBe("2026-12-21");
    expect(normalizeDate("12/20/2026", now)).toBeNull();
    expect(normalizeDate("2027-06-01", now)).toBeNull();
  });
});

describe("database guarantees", () => {
  it("makes the event log append-only", () => {
    repo.createAccount(exampleAccount, ctx);
    expect(raw(sql`UPDATE events SET actor = 'x'`)).toThrow(/append-only/);
    expect(raw(sql`DELETE FROM events`)).toThrow(/append-only/);
  });

  it("enforces foreign keys", () => {
    expect(
      raw(
        sql`INSERT INTO signals (signal_key, account_id, signal_type, description, source_url, signal_date, checked_at)
            VALUES ('k', 999, 't', 'd', 'https://a.example', '2026-12-01', '2026-12-01T00:00:00.000Z')`,
      ),
    ).toThrow(/FOREIGN KEY/);
  });

  it("blocks suppressed inserts at the database level", () => {
    repo.addSuppression({ type: "domain", value: "blocked.example", reason: "competitor", addedBy: "Ujjwal" }, ctx);
    const ts = "2026-12-01T00:00:00.000Z";
    expect(
      raw(
        sql`INSERT INTO accounts (domain, name, source_url, source_date, checked_at, created_at, updated_at)
            VALUES ('app.blocked.example', 'B', 'https://a.example', '2026-12-01', ${ts}, ${ts}, ${ts})`,
      ),
    ).toThrow(/suppressed/);
  });

  it("rolls back and logs a failure event when a write fails", () => {
    connection.db.run(
      sql.raw(`CREATE TRIGGER boom BEFORE INSERT ON events WHEN NEW.outcome = 'created' BEGIN SELECT RAISE(ABORT, 'boom'); END;`),
    );
    expect(() => repo.createAccount(exampleAccount, ctx)).toThrow();
    expect(repo.listAccounts()).toHaveLength(0);
    const [failure] = repo.listEvents({ outcome: "failed" });
    expect(failure.action).toBe("account.create");
    expect(failure.details.reason).toContain("boom");
  });

  it("redacts secrets in event details", () => {
    repo.recordRejection("account", "account.create", "bad", ctx, {
      apiKey: "sk-123",
      url: "https://a.example/?token=abc",
    });
    const details = JSON.stringify(repo.listEvents()[0].details);
    expect(details).not.toContain("sk-123");
    expect(details).not.toContain("abc");
  });
});

describe("records", () => {
  it("never overwrites with blanks", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    repo.updateAccount({ id: account.id, name: "  ", segment: "", status: "qualified" }, ctx);
    expect(repo.getAccountByDomain(account.domain)).toMatchObject({
      name: "Example Protocol",
      segment: "web3",
      status: "qualified",
    });
  });

  it("dedupes people, signals and opportunities", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    const personInput = {
      accountId: account.id,
      name: "Ada Example",
      email: "ada@example-protocol.example",
      emailVerificationStatus: "valid" as const,
      sourceUrl: "https://example-protocol.example/team",
    };
    const signalInput = {
      accountId: account.id,
      signalType: "Launch",
      description: "Launch",
      sourceUrl: "https://news.example/l",
      signalDate: "2026-12-20",
    };
    const person = repo.createPerson(personInput, ctx).record!;
    const signal = repo.createSignal(signalInput, ctx).record!;
    expect(repo.createPerson(personInput, ctx).outcome).toBe("duplicate");
    expect(repo.createSignal({ ...signalInput, sourceUrl: "https://NEWS.example/l/" }, ctx).outcome).toBe("duplicate");

    const opp = { personId: person.id, signalId: signal.id, sourceUrl: signal.sourceUrl };
    expect(repo.createOpportunity(opp, ctx).outcome).toBe("created");
    expect(repo.createOpportunity(opp, ctx).outcome).toBe("duplicate");
    expect(repo.listQueuedOpportunities()).toHaveLength(1);

    repo.addSuppression({ type: "email", value: "ADA@example-protocol.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    expect(repo.listQueuedOpportunities()).toHaveLength(0);
    expect(repo.createOpportunity(opp, ctx).outcome).toBe("suppressed");
  });

  it("rejects a verification status without an email", () => {
    const account = repo.createAccount(exampleAccount, ctx).record!;
    const result = repo.createPerson(
      { accountId: account.id, name: "X", emailVerificationStatus: "valid", sourceUrl: "https://a.example" },
      ctx,
    );
    expect(result.outcome).toBe("rejected");
  });

  it("seeds demo data idempotently", () => {
    seedDemo(repo);
    const before = [repo.listAccounts().length, repo.listPeople().length, repo.listSignals().length, repo.listOpportunities().length];
    seedDemo(repo);
    const after = [repo.listAccounts().length, repo.listPeople().length, repo.listSignals().length, repo.listOpportunities().length];
    expect(before).toEqual([4, 1, 1, 1]);
    expect(after).toEqual(before);
  });
});

describe("csv", () => {
  it("parses quoted fields and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n')[1].cells).toEqual(["x, y", 'he said "hi"']);
  });

  it("fails the run on a bad header", () => {
    const report = importAccountsCsv(repo, "name,website\nA,a.example", { actor: "test" });
    expect(report.error).toContain("missing columns");
    expect(report.run.status).toBe("failed");
    expect(repo.listEvents({ outcome: "failed" })).toHaveLength(1);
  });

  it("rejects rows with the wrong column count", () => {
    const report = importAccountsCsv(repo, `${HEADER}\nA,a.example`, { actor: "test" });
    expect(report.rows[0].outcome).toBe("rejected");
  });

  it("neutralizes formulas on export", () => {
    expect(toCsv(["v"], [{ v: "=1+1" }])).toContain("'=1+1");
  });
});
