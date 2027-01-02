import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openStore, type Account, type Person, type Repository, type Store } from "../src/lib/db";
import { requireDatabaseUrl } from "../src/lib/db/postgres-client";
import * as sqliteSchema from "../src/lib/db/schema";
import * as pgSchema from "../src/lib/db/schema.pg";
import { exportedTableNames } from "../src/lib/db/schema-tables";
import { planSqliteToPg } from "../src/lib/db/sqlite-to-pg";
import { generateDraftForAccount } from "../src/lib/drafting/engine";
import { DeterministicDraftProvider } from "../src/lib/drafting/providers";
import { approveDraft } from "../src/lib/outbound/approval";
import { pullWorkspaceFromCrm, pushWorkspaceToCrm } from "../src/lib/crm/service";
import type { CrmActivity, CrmDealUpdate, CrmPushResult, CrmSyncProvider } from "../src/lib/crm/types";
import { saveWorkspaceSecret } from "../src/lib/security/crypto";
import { copyTestBrain, ctx } from "./helpers";

const ENC_KEY = "a".repeat(64);
const ATTIO_KEY = "attio_live_secret_key_7788";

let store: Store;
let repo: Repository;
let dir: string;
const previousKey = process.env.APP_ENCRYPTION_KEY;
const previousHubspot = process.env.HUBSPOT_ACCESS_TOKEN;
const previousAttio = process.env.ATTIO_API_KEY;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-crm-"));
  copyTestBrain(dir);
  store = openStore(path.join(dir, "test.db"));
  repo = store.repo;
  process.env.APP_ENCRYPTION_KEY = ENC_KEY;
  delete process.env.HUBSPOT_ACCESS_TOKEN;
  delete process.env.ATTIO_API_KEY;
});

afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (previousKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
  else process.env.APP_ENCRYPTION_KEY = previousKey;
  if (previousHubspot === undefined) delete process.env.HUBSPOT_ACCESS_TOKEN;
  else process.env.HUBSPOT_ACCESS_TOKEN = previousHubspot;
  if (previousAttio === undefined) delete process.env.ATTIO_API_KEY;
  else process.env.ATTIO_API_KEY = previousAttio;
});

async function seedApproved(domain: string, name: string, personName: string, email: string, verification: "valid" | "catch_all") {
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const account = repo.createAccount({ name, website: domain, segment: "web3", sourceUrl, sourceDate: "2026-12-22" }, ctx).record!;
  repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch`, sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" }, ctx);
  const person = repo.createPerson({ accountId: account.id, name: personName, title: "CTO", email, emailVerificationStatus: verification, sourceUrl: `https://${domain}/team` }, ctx).record!;
  repo.recordQualification({ accountId: account.id, status: "shortlisted", score: 90, reasons: ["test"] }, ctx);
  if (verification === "valid") {
    const report = await generateDraftForAccount(account.id, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now: new Date("2026-12-29T12:00:00.000Z"), maxDrafts: 10 });
    expect(report.outcomes[0]?.status).toBe("pending_review");
    expect(approveDraft(report.outcomes[0].draft!.id, { approverName: "Ujjwal Dubey" }, { repo, brainDir: dir }).ok).toBe(true);
  }
  return { account, person };
}

class RecordingHubSpot implements CrmSyncProvider {
  readonly name = "hubspot" as const;
  companyCalls: string[] = [];
  contactCalls: string[] = [];
  constructor(private action: CrmPushResult["action"] = "created") {}
  async pushCompany(account: Account): Promise<CrmPushResult> {
    this.companyCalls.push(account.domain);
    return { remoteId: `hs-co-${account.id}`, action: this.action };
  }
  async pushContact(person: Person): Promise<CrmPushResult> {
    this.contactCalls.push(person.email ?? "");
    return { remoteId: `hs-pe-${person.id}`, action: this.action };
  }
  async pushActivity(activity: CrmActivity): Promise<CrmPushResult> {
    return { remoteId: `hs-act-${activity.kind}`, action: "created" };
  }
  async pullDealUpdates(): Promise<CrmDealUpdate[]> {
    return [];
  }
}

describe("example 1: schema parity", () => {
  it("exports every SQLite table name from schema.pg.ts", () => {
    const sqliteTables = exportedTableNames(sqliteSchema as unknown as Record<string, unknown>);
    const pgTables = exportedTableNames(pgSchema as unknown as Record<string, unknown>);
    expect(sqliteTables.length).toBeGreaterThan(20);
    expect(pgTables).toEqual(sqliteTables);
    expect(sqliteTables).toContain("crm_sync_links");
    expect(sqliteTables).toContain("workspaces");
    expect(sqliteTables).toContain("sender_inboxes");
  });

  it("rejects a missing or non-postgres DATABASE_URL", () => {
    expect(() => requireDatabaseUrl({})).toThrow(/DATABASE_URL is missing/);
    expect(() => requireDatabaseUrl({ DATABASE_URL: "file:data/gtm.db" })).toThrow(/postgres/);
  });
});

describe("example 2: HubSpot push skips catch_all and suppression", () => {
  it("pushes the valid approved contact once and stays idempotent", async () => {
    const nova = await seedApproved("nova-vault.example", "Nova Vault", "Alice Fixture", "alice@nova-vault.example", "valid");
    repo.createPerson({ accountId: nova.account.id, name: "Casey Catch", title: "COO", email: "casey@nova-vault.example", emailVerificationStatus: "catch_all", sourceUrl: "https://nova-vault.example/team" }, ctx);
    await seedApproved("blocked.example", "Blocked Co", "Blair Block", "blair@blocked.example", "valid");
    repo.addSuppression({ type: "domain", value: "blocked.example", reason: "test block", addedBy: "test" }, ctx);

    const provider = new RecordingHubSpot();
    const first = await pushWorkspaceToCrm("default", { repo, actor: "test", provider });
    expect(provider.companyCalls).toEqual(["nova-vault.example"]);
    expect(provider.contactCalls).toEqual(["alice@nova-vault.example"]);
    expect(first.pushed).toBe(2);
    const links = repo.listCrmSyncLinks().filter((link) => link.provider === "hubspot");
    expect(links.map((link) => `${link.entityType}:${link.localId}`).sort()).toEqual([`account:${nova.account.id}`, `person:${nova.person.id}`].sort());

    const secondProvider = new RecordingHubSpot("updated");
    await pushWorkspaceToCrm("default", { repo, actor: "test", provider: secondProvider });
    expect(repo.listCrmSyncLinks().filter((link) => link.provider === "hubspot")).toHaveLength(2);
    expect(secondProvider.companyCalls).toEqual(["nova-vault.example"]);
  });
});

describe("example 3: Attio BYOK upsert", () => {
  it("calls Attio matching_attribute endpoints and never logs the API key", async () => {
    await seedApproved("nova-vault.example", "Nova Vault", "Alice Fixture", "alice@nova-vault.example", "valid");
    saveWorkspaceSecret("default", "ATTIO_API_KEY", ATTIO_KEY, { repo, env: process.env, actor: "test" });
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      urls.push(String(url));
      expect(String(init?.headers && (init.headers as Record<string, string>).Authorization)).toContain("Bearer ");
      if (String(url).includes("/v2/objects/companies/records")) {
        return new Response(JSON.stringify({ data: { id: { record_id: "attio-co-1" } } }), { status: 200 });
      }
      if (String(url).includes("/v2/objects/people/records")) {
        return new Response(JSON.stringify({ data: { id: { record_id: "attio-pe-1" } } }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: { id: { note_id: "attio-note-1" } } }), { status: 200 });
    });

    const summary = await pushWorkspaceToCrm("default", { repo, actor: "test", env: process.env });
    expect(summary.provider).toBe("attio");
    expect(urls.some((url) => url.includes("matching_attribute=domains"))).toBe(true);
    expect(urls.some((url) => url.includes("matching_attribute=email_addresses"))).toBe(true);
    expect(repo.listCrmSyncLinks().some((link) => link.remoteId === "attio-co-1")).toBe(true);
    expect(repo.listCrmSyncLinks().some((link) => link.remoteId === "attio-pe-1")).toBe(true);
    const dumped = JSON.stringify(repo.listAllEvents());
    expect(dumped).not.toContain(ATTIO_KEY);
    expect(summary.details.join(" ")).not.toContain(ATTIO_KEY);
  });
});

describe("example 4: pull deal stages", () => {
  it("stores remote_stage and logs crm_stage_pulled", async () => {
    const nova = await seedApproved("nova-vault.example", "Nova Vault", "Alice Fixture", "alice@nova-vault.example", "valid");
    const pusher = new RecordingHubSpot();
    await pushWorkspaceToCrm("default", { repo, actor: "test", provider: pusher });
    const puller: CrmSyncProvider = {
      name: "hubspot",
      pushCompany: async (account) => ({ remoteId: `hs-co-${account.id}`, action: "updated" }),
      pushContact: async (person) => ({ remoteId: `hs-pe-${person.id}`, action: "updated" }),
      pushActivity: async () => ({ remoteId: "hs-act", action: "created" }),
      pullDealUpdates: async () => [{ remoteCompanyId: `hs-co-${nova.account.id}`, dealStage: "qualified_meeting", updatedAt: "2027-01-02T00:00:00.000Z" }],
    };
    const pulled = await pullWorkspaceFromCrm("default", { repo, actor: "test", provider: puller });
    expect(pulled.pulled).toBe(1);
    const link = repo.listCrmSyncLinks().find((row) => row.entityType === "account" && row.localId === nova.account.id);
    expect(link?.remoteStage).toBe("qualified_meeting");
    expect(repo.listAllEvents().some((event) => event.action === "crm_stage_pulled")).toBe(true);
  });
});

describe("example 5: sync cap and sqlite-to-pg dry-run", () => {
  it("stops at MAX_CRM_SYNCS_PER_RUN and reports table order without Postgres", async () => {
    for (let i = 1; i <= 5; i++) {
      await seedApproved(`cap-${i}.example`, `Cap ${i}`, `Person ${i}`, `p${i}@cap-${i}.example`, "valid");
    }
    const provider = new RecordingHubSpot();
    const summary = await pushWorkspaceToCrm("default", { repo, actor: "test", provider, maxSyncs: 2 });
    expect(summary.pushed).toBe(2);
    expect(summary.capReached).toBe(true);
    expect(repo.listAllEvents().some((event) => event.action === "cap_reached")).toBe(true);

    const plan = planSqliteToPg(store.path);
    expect(plan.tables[0]?.table).toBe("workspaces");
    expect(plan.tables.map((row) => row.table)).toContain("crm_sync_links");
    expect(plan.tables.find((row) => row.table === "accounts")?.rows).toBe(5);
    expect(plan.tables.find((row) => row.table === "workspaces")?.rows).toBeGreaterThan(0);
  });
});
