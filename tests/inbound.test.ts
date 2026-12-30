import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/inbound/route";
import { brainDir, loadBrain } from "../src/lib/brain/loader";
import { BRAIN_FILES } from "../src/lib/brain/schemas";
import { openStore, type Repository, type Store } from "../src/lib/db";
import { BRIEF_LABELS, formatFiveLineBrief } from "../src/lib/inbound/brief";
import { DryRunInboundProvider, ExaInboundProvider, getInboundProvider, INBOUND_FIXTURES } from "../src/lib/inbound/enrichment";
import { DryRunSlackNotifier, getInboundNotifier, SlackWebhookNotifier } from "../src/lib/inbound/notifier";
import { isPersonalEmailDomain, loadInboundConfig, routeInboundLead } from "../src/lib/inbound/routing";
import { handleInboundSubmission, inboundEmailSchema, type InboundOptions } from "../src/lib/inbound/service";
import type { InboundEnrichment, InboundEnrichmentProvider, InboundLookupResult } from "../src/lib/inbound/types";
import { ctx } from "./helpers";

const scheduled: (() => Promise<void>)[] = [];
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => scheduled.push(task) }));

let store: Store;
let repo: Repository;
let dir: string;
let dbPath: string;
const now = new Date("2026-12-29T12:00:00.000Z");
const config = loadInboundConfig({ INBOUND_FALLBACK_OWNER: "Fallback Owner" });
const nova = () => structuredClone(INBOUND_FIXTURES["nova-vault.example"]);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-inbound-"));
  for (const f of BRAIN_FILES) fs.copyFileSync(path.join(brainDir(), f), path.join(dir, f));
  dbPath = path.join(dir, "test.db");
  store = openStore(dbPath);
  repo = store.repo;
  scheduled.length = 0;
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function mockProvider(impl: (domain: string) => Promise<InboundLookupResult> = async () => ({ enrichment: nova(), raw: { ok: true } })) {
  const lookup = vi.fn(impl);
  const provider: InboundEnrichmentProvider = { name: "mock-exa", mode: "live", endpoint: "POST /search", lookup };
  return { provider, lookup };
}

function options(provider: InboundEnrichmentProvider, extra: Partial<InboundOptions> = {}): InboundOptions {
  return { repo, actor: "test", brainDir: dir, provider, notifier: new DryRunSlackNotifier(), config, now, ...extra };
}

function expectBrief(text: string | null) {
  const lines = (text ?? "").split("\n");
  expect(lines).toHaveLength(5);
  BRIEF_LABELS.forEach((label, i) => expect(lines[i].startsWith(`${label} `)).toBe(true));
  return lines;
}

const eventsFor = (action: string) => repo.listAllEvents().filter((e) => e.action === action);

describe("inbound examples", () => {
  it("1. saves first, enriches, routes to web3_audit_priority and logs a dry-run brief", async () => {
    const { provider, lookup } = mockProvider(async (domain) => {
      expect(domain).toBe("nova-vault.example");
      expect(repo.listInboundLeads()[0].status).toBe("received");
      await new Promise((r) => setTimeout(r, 120));
      return { enrichment: nova(), raw: { source: "mock" } };
    });
    const { lead } = await handleInboundSubmission("  CTO@Nova-Vault.example ", options(provider));
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lead).toMatchObject({ email: "cto@nova-vault.example", status: "routed", enrichmentStatus: "success", routeBucket: "web3_audit_priority", assignedOwner: "Ujjwal Dubey", notificationStatus: "dry_run", fallbackReason: null });
    expect(lead.enrichmentDurationMs).toBeGreaterThanOrEqual(100);
    const lines = expectBrief(lead.briefText);
    expect(lines[0]).toBe("Who: cto@nova-vault.example (verify role manually)");
    expect(lines[1]).toContain("Nova Vault (nova-vault.example)");
    expect(lines[2]).toContain("2026-12-22");
    expect(lines[2]).toContain("https://blog.nova-vault.example/mainnet");
    expect(lines[3]).toBe("Stack: Solidity, Ethereum");
    expect(lines[4]).toContain("Ujjwal Dubey");
    expect(repo.getAccountByDomain("nova-vault.example")?.id).toBe(lead.accountId);
    expect(repo.listRawLogs()[0]).toMatchObject({ operation: "inbound_lookup", response: { source: "mock" } });
    expect(eventsFor("inbound.notification")[0].details).toMatchObject({ status: "dry_run" });
    expect(repo.listDrafts()).toHaveLength(0);
  });

  it("2a. keeps the lead and falls back when enrichment times out", async () => {
    const { provider } = mockProvider(() => new Promise(() => {}));
    const { lead } = await handleInboundSubmission("founder@flaky-chain.example", options(provider, { config: { ...config, timeoutMs: 30 } }));
    expect(lead).toMatchObject({ status: "fallback_human", enrichmentStatus: "timeout", routeBucket: "fallback_human", assignedOwner: "Fallback Owner" });
    expect(lead.fallbackReason).toContain("timed out");
    expect(expectBrief(lead.briefText)[1]).toBe("Company: Unknown — lookup failed");
    expect(eventsFor("inbound.enrichment")[0].outcome).toBe("failed");
  });

  it("2b. keeps the lead and falls back on an HTTP 500", async () => {
    const { provider } = mockProvider(async () => {
      throw Object.assign(new Error("server error"), { statusCode: 500 });
    });
    const { lead } = await handleInboundSubmission("founder@flaky-chain.example", options(provider));
    expect(repo.listInboundLeads()).toHaveLength(1);
    expect(lead).toMatchObject({ status: "fallback_human", enrichmentStatus: "failed", assignedOwner: "Fallback Owner" });
    expect(lead.briefText).toContain("Unknown — lookup failed");
    expect(repo.listRawLogs()[0].httpStatus).toBe(500);
    expect(eventsFor("inbound.enrichment")[0].outcome).toBe("failed");
  });

  it("3. skips Exa for personal email domains", async () => {
    const { provider, lookup } = mockProvider();
    const { lead } = await handleInboundSubmission("alex.dev@gmail.com", options(provider));
    expect(lookup).not.toHaveBeenCalled();
    expect(lead).toMatchObject({ enrichmentStatus: "skipped_personal_email", status: "fallback_human", routeBucket: "fallback_human", assignedOwner: "Fallback Owner" });
    expect(expectBrief(lead.briefText)[1]).toBe("Company: Unknown — personal email");
  });

  it("4. dedupes a repeat submission within 5 minutes", async () => {
    const { provider, lookup } = mockProvider();
    const notifier = new DryRunSlackNotifier();
    const notify = vi.spyOn(notifier, "notify");
    const first = await handleInboundSubmission("cto@nova-vault.example", options(provider, { notifier }));
    const second = await handleInboundSubmission("CTO@nova-vault.example", options(provider, { notifier, now: new Date(now.getTime() + 4 * 60_000) }));
    expect(second.duplicate).toBe(true);
    expect(second.lead.id).toBe(first.lead.id);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(eventsFor("duplicate_inbound")).toHaveLength(1);
    const later = await handleInboundSubmission("cto@nova-vault.example", options(provider, { notifier, now: new Date(now.getTime() + 6 * 60_000) }));
    expect(later.duplicate).toBe(false);
  });

  it("5. saves and flags a suppressed domain submitted through /api/inbound", async () => {
    repo.addSuppression({ type: "domain", value: "blocked-co.example", reason: "do not contact", addedBy: "test" }, ctx);
    vi.stubEnv("GTM_BRAIN_DIR", dir);
    vi.stubEnv("EXA_API_KEY", "");
    vi.stubEnv("SLACK_INBOUND_WEBHOOK_URL", "");
    vi.stubEnv("INBOUND_FALLBACK_OWNER", "Fallback Owner");
    const g = globalThis as typeof globalThis & { __gtmStore?: Store };
    g.__gtmStore = store;
    try {
      const response = await POST(new Request("http://localhost/api/inbound", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ceo@blocked-co.example" }) }));
      expect(response.status).toBe(202);
      const body = await response.json();
      expect(body).toMatchObject({ ok: true, status: "received" });
      expect(repo.getInboundLead(body.id)?.status).toBe("received");
      for (const task of scheduled) await task();
      const lead = repo.getInboundLead(body.id)!;
      expect(lead).toMatchObject({ suppressionFlag: true, status: "fallback_human", enrichmentStatus: "skipped_suppressed", assignedOwner: "Fallback Owner", accountId: null });
      expect(lead.briefText).toContain("review the suppression match manually");
      expect(eventsFor("inbound.suppressed")[0].outcome).toBe("suppressed");
      expect(repo.listAccounts()).toHaveLength(0);
    } finally {
      delete g.__gtmStore;
    }
  });
});

describe("inbound rules", () => {
  it("validates email and rejects bad API requests without leaking details", async () => {
    expect(inboundEmailSchema.safeParse("nope").success).toBe(false);
    await expect(handleInboundSubmission("nope", options(mockProvider().provider))).rejects.toThrow();
    const bad = await POST(new Request("http://localhost/api/inbound", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(bad.status).toBe(400);
    const form = await POST(new Request("http://localhost/api/inbound", { method: "POST", body: "email=a@b.example" }));
    expect(form.status).toBe(415);
  });

  it("detects personal domains", () => {
    for (const d of ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me", "protonmail.com"]) expect(isPersonalEmailDomain(d)).toBe(true);
    expect(isPersonalEmailDomain("nova-vault.example")).toBe(false);
  });

  it("routes by ICP segment and fit", () => {
    const brain = loadBrain({ dir });
    const route = (patch: Partial<InboundEnrichment>) =>
      routeInboundLead({ email: "a@x.example", domain: "x.example", enrichmentStatus: "success", enrichment: { ...nova(), domain: "x.example", signal: null, fitSummary: null, ...patch }, suppressionReason: null, failureReason: null, owners: config.owners }, brain);
    expect(route({ segment: "fintech" })).toMatchObject({ route: "security_review", owner: "Sanil Almeida" });
    expect(route({ segment: "other", fitScore: 75 }).route).toBe("web3_audit_priority");
    expect(route({ segment: "other", fitScore: 40 })).toMatchObject({ route: "general_inbound", owner: "Ujjwal Dubey" });
    expect(route({ segment: "audit-firm" }).route).toBe("fallback_human");
  });

  it("falls back on empty results, missing brain and the daily cap", async () => {
    const empty = await handleInboundSubmission("a@empty.example", options(mockProvider(async () => ({ enrichment: null, raw: {} })).provider));
    expect(empty.lead).toMatchObject({ status: "fallback_human", enrichmentStatus: "failed" });

    const { provider, lookup } = mockProvider();
    const capped = await handleInboundSubmission("cto@nova-vault.example", options(provider, { config: { ...config, lookupsPerDay: 1 } }));
    expect(lookup).not.toHaveBeenCalled();
    expect(capped.lead.fallbackReason).toContain("cap");

    const noBrain = await handleInboundSubmission("b@other.example", options(provider, { brainDir: path.join(dir, "missing") }));
    expect(noBrain.lead.status).toBe("fallback_human");
    expectBrief(noBrain.lead.briefText);
  });

  it("keeps existing account data and uses stored contacts", async () => {
    const account = repo.createAccount({ name: "Stored Name", website: "nova-vault.example", segment: "web3", sourceUrl: "https://nova-vault.example", sourceDate: "2026-12-01" }, ctx).record!;
    repo.createPerson({ accountId: account.id, name: "Alice Fixture", title: "CTO", email: "cto@nova-vault.example", sourceUrl: "https://nova-vault.example/team" }, ctx);
    const { provider } = mockProvider(async () => ({ enrichment: { ...nova(), segment: null, fitSummary: null }, raw: {} }));
    const { lead } = await handleInboundSubmission("cto@nova-vault.example", options(provider));
    expect(repo.getAccount(account.id)).toMatchObject({ name: "Stored Name", segment: "web3" });
    expect(lead.briefText).toContain("Who: Alice Fixture, CTO <cto@nova-vault.example>");
  });

  it("never mentions coming-soon products and adds CAL_COM_URL", () => {
    const lead = { email: "a@nova-vault.example", domain: "nova-vault.example", receivedAt: now.toISOString(), enrichmentStatus: "success" as const, suppressionFlag: false };
    const e = { ...nova(), stack: ["Solidity", "Agent Shield"], signal: { ...nova().signal!, description: "Uses Site Guard" } };
    const brief = formatFiveLineBrief(lead, e, { route: "general_inbound", owner: "Ujjwal Dubey", fallbackReason: null, segmentId: null, segmentLabel: null, offer: "Ops Hub", calComUrl: "https://cal.com/knox/intro" });
    expect(brief.text).not.toMatch(/Site Guard|Agent Shield|Ops Hub/);
    expect(brief.stack).toBe("Solidity");
    expect(brief.next).toContain("https://cal.com/knox/intro");
  });

  it("dry-run provider only knows fixtures and writes no accounts", async () => {
    expect(getInboundProvider(8000, {})).toBeInstanceOf(DryRunInboundProvider);
    const known = await handleInboundSubmission("cto@nova-vault.example", options(new DryRunInboundProvider()));
    expect(known.lead).toMatchObject({ enrichmentStatus: "dry_run", status: "routed", accountId: null });
    const unknown = await handleInboundSubmission("cto@real-company.example", options(new DryRunInboundProvider()));
    expect(unknown.lead.status).toBe("fallback_human");
    expect(repo.listAccounts()).toHaveLength(0);
  });

  it("Exa provider requires a matching domain and a cited source", async () => {
    const content = { name: "Nova Vault", website: "nova-vault.example", segment: "defi", source_url: "https://nova-vault.example", source_date: "2026-12-20", stack: ["Solidity"], signal_type: "launch_or_funding", signal_description: "Launched", signal_url: "https://uncited.example/x", signal_date: "2026-12-20" };
    const search = vi.fn(async () => ({ results: [{ url: "https://nova-vault.example/" }], output: { content } }));
    const provider = new ExaInboundProvider({ search });
    const ok = await provider.lookup("nova-vault.example");
    expect(ok.enrichment).toMatchObject({ companyName: "Nova Vault", stack: ["Solidity"], signal: null });
    expect((await provider.lookup("other.example")).enrichment).toBeNull();
  });

  it("Slack failures are recorded without losing the lead or leaking the webhook", async () => {
    expect(getInboundNotifier({})).toBeInstanceOf(DryRunSlackNotifier);
    const url = "https://hooks.slack.com/services/T000/B000/SECRET";
    expect(getInboundNotifier({ SLACK_INBOUND_WEBHOOK_URL: url })).toBeInstanceOf(SlackWebhookNotifier);
    const notifier = new SlackWebhookNotifier(url, async () => {
      throw new Error(`failed ${url}`);
    });
    const { lead } = await handleInboundSubmission("cto@nova-vault.example", options(mockProvider().provider, { notifier }));
    expect(lead).toMatchObject({ status: "routed", notificationStatus: "failed", notificationError: "Slack request failed" });
    expect(JSON.stringify(repo.listAllEvents())).not.toContain("SECRET");

    const fetcher = vi.fn(async () => new Response("ok"));
    const sent = await new SlackWebhookNotifier(url, fetcher).notify({ leadId: 1, owner: "Ujjwal Dubey", route: "general_inbound", brief: "Who: <!channel>" });
    expect(sent.status).toBe("sent");
    expect(String((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body)).toContain("&lt;!channel&gt;");
  });

  it("SQLite enforces inbound constraints", async () => {
    const { lead } = await handleInboundSubmission("cto@nova-vault.example", options(mockProvider().provider));
    const db = new Database(dbPath);
    try {
      expect(() => db.prepare("DELETE FROM inbound_leads WHERE id = ?").run(lead.id)).toThrow();
      expect(() => db.prepare("UPDATE inbound_leads SET brief_text = 'x' WHERE id = ?").run(lead.id)).toThrow();
      expect(() => db.prepare("INSERT INTO inbound_leads (email, domain, received_at) VALUES ('A@b.example', 'b.example', ?)").run(now.toISOString())).toThrow();
      const id = db.prepare("INSERT INTO inbound_leads (email, domain, received_at) VALUES ('a@b.example', 'b.example', ?)").run(now.toISOString()).lastInsertRowid;
      expect(() => db.prepare("UPDATE inbound_leads SET status = 'fallback_human', enrichment_status = 'failed', route_bucket = 'fallback_human', assigned_owner = 'X Y', brief_text = 'Who: a', completed_at = ? WHERE id = ?").run(now.toISOString(), id)).toThrow();
    } finally {
      db.close();
    }
  });
});
