import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as cronGet, POST as cronPost } from "../src/app/api/cron/monday/route";
import { GET as healthGet } from "../src/app/api/health/route";
import { POST as webhookPost } from "../src/app/api/webhooks/exa-monitor/route";
import { brainDir } from "../src/lib/brain/loader";
import { BRAIN_FILES } from "../src/lib/brain/schemas";
import { openStore, type Repository, type Store } from "../src/lib/db";
import { approveDraft } from "../src/lib/outbound/approval";
import { logReply } from "../src/lib/outbound/replies";
import { sendApprovedDraft } from "../src/lib/outbound/sender";
import { processExaMonitorWebhook } from "../src/lib/production/exa-webhook";
import { seedMondayFixtures } from "../src/lib/production/fixtures";
import { checkHealth } from "../src/lib/production/health";
import { computeAndSaveWeeklyMetrics, isoWeekStart } from "../src/lib/production/metrics";
import { mondayRunDoneThisWeek, runMondayLoop } from "../src/lib/production/monday-run";
import { signExaPayload, verifyCronSecret, verifyExaSignature } from "../src/lib/production/signature";
import { getFixtureEnrichmentProviders } from "../src/lib/providers/enrichment";
import { ctx } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
let dbPath: string;
const SECRET = "whsec-test-value-123";
const g = globalThis as typeof globalThis & { __gtmStore?: Store };
const today = () => new Date().toISOString().slice(0, 10);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-prod-"));
  for (const f of BRAIN_FILES) fs.copyFileSync(path.join(brainDir(), f), path.join(dir, f));
  dbPath = path.join(dir, "test.db");
  store = openStore(dbPath);
  repo = store.repo;
  g.__gtmStore = store;
  vi.stubEnv("GTM_BRAIN_DIR", dir);
  vi.stubEnv("EXA_MONITOR_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("CRON_SECRET", "");
  vi.stubEnv("ENABLE_LIVE_SEND", "false");
  vi.stubEnv("DRAFT_PROVIDER", "dry-run");
  vi.stubEnv("EXA_API_KEY", "");
  vi.stubEnv("MAX_MONDAY_DRAFTS", "");
  vi.stubEnv("MAX_MONDAY_ENRICHMENTS", "");
});
afterEach(() => {
  delete g.__gtmStore;
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const signal = (patch: Record<string, unknown> = {}) => ({
  domain: "nova-vault.example",
  company_name: "Nova Vault",
  segment: "web3",
  signal_type: "launch_or_funding",
  description: "Nova Vault announced its mainnet launch",
  source_url: "https://blog.nova-vault.example/mainnet",
  signal_date: today(),
  evidence_kind: "first_hand",
  ...patch,
});

function post(body: string, signature?: string) {
  return webhookPost(new Request("http://localhost/api/webhooks/exa-monitor", { method: "POST", body, headers: signature ? { "Exa-Signature": signature } : {} }));
}
const events = (action: string) => repo.listAllEvents().filter((e) => e.action === action);
const loop = (extra: Parameters<typeof runMondayLoop>[0] = {}) => runMondayLoop({ repo, brainDir: dir, actor: "test", dryRun: true, ...extra });

describe("production examples", () => {
  it("1. rejects missing or tampered webhook signatures", async () => {
    const body = JSON.stringify({ delivery_key: "d1", signals: [signal()] });
    expect((await post(body)).status).toBe(401);
    expect((await post(body.replace("Nova", "Fake"), signExaPayload(body, SECRET))).status).toBe(401);
    vi.stubEnv("EXA_MONITOR_WEBHOOK_SECRET", "");
    expect((await post(body, signExaPayload(body, SECRET))).status).toBe(401);
    expect(repo.listAccounts()).toHaveLength(0);
    expect(repo.listSignals()).toHaveLength(0);
    expect(events("webhook_signature_invalid")).toHaveLength(3);
    expect(JSON.stringify(repo.listAllEvents())).not.toContain(SECRET);
    expect(repo.listWebhookDeliveries().every((d) => d.status === "invalid_signature" && d.itemsReceived === 0)).toBe(true);
  });

  it("2. stores one scored signal, rejects a linkless one and dedupes the redelivery", async () => {
    const body = JSON.stringify({ delivery_key: "d2", signals: [signal(), signal({ source_url: "" })] });
    const first = await (await post(body, signExaPayload(body, SECRET))).json();
    expect(first).toMatchObject({ status: "processed", itemsReceived: 2, signalsCreated: 1, signalsRejected: 1 });
    const [stored] = repo.listSignals();
    expect(stored.totalScore).toBeGreaterThan(0);
    expect(stored.rawLogId).toBe(repo.listRawLogs()[0].id);
    expect(events("webhook.signal")[0].details.reason).toBe("no link, no signal");

    const second = await (await post(body, signExaPayload(body, SECRET))).json();
    expect(second).toMatchObject({ status: "duplicate", signalsCreated: 0 });
    expect(repo.listSignals()).toHaveLength(1);
    expect(repo.listWebhookDeliveries()[0].status).toBe("duplicate");

    const again = JSON.stringify({ delivery_key: "d3", signals: [signal()] });
    expect(await (await post(again, signExaPayload(again, SECRET))).json()).toMatchObject({ signalsCreated: 0, duplicates: 1 });
  });

  it("3. Monday loop suppresses, qualifies, caps and queues without sending", async () => {
    seedMondayFixtures(repo, "test");
    const report = await loop({ maxDrafts: 2 });
    expect(report.funnel).toMatchObject({ total: 6, suppressed: 1, disqualified: 1, qualified: 4, candidates: 4, capped: 2, queued: 2 });
    const drafts = repo.listDrafts();
    expect(drafts).toHaveLength(2);
    expect(drafts.every((d) => d.status === "pending_review" && d.wordCount! < 55)).toBe(true);
    const domains = drafts.map((d) => repo.getAccount(d.accountId)!.domain);
    expect(domains).not.toContain("muted-labs.example");
    expect(domains).not.toContain("rival-audit.example");
    expect(repo.listSends()).toHaveLength(0);
    expect(repo.listApprovals()).toHaveLength(0);
    expect(repo.listWeeklyMetrics()).toHaveLength(1);
    expect(report.metrics).toMatchObject({ weekStart: isoWeekStart(), rowsKept: 4, draftsQueued: 2, sendsCount: 0, bounceRate: 0 });
    const order = repo.listAllEvents().filter((e) => e.action.startsWith("monday.")).map((e) => e.action);
    expect(order).toEqual(["monday.suppress", "monday.qualify", "monday.enrich", "monday.dedupe", "monday.queue", "monday.funnel"]);
  });

  it("4. re-running the Monday loop creates no duplicate drafts", async () => {
    seedMondayFixtures(repo, "test");
    await loop({ maxDrafts: 2 });
    const before = repo.listDrafts().map((d) => d.opportunityId);
    const second = await loop();
    expect(second.funnel).toMatchObject({ deduped: 2, queued: 2 });
    const third = await loop();
    expect(third.funnel).toMatchObject({ deduped: 4, queued: 0 });
    const ids = repo.listDrafts().map((d) => d.opportunityId);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual(expect.arrayContaining(before));
    expect(third.metrics.draftsQueued).toBe(4);
    expect(repo.listWeeklyMetrics()).toHaveLength(1);
  });

  it("5. cron requires the bearer secret and health exposes only booleans", async () => {
    const cron = (auth?: string) => new Request("http://localhost/api/cron/monday", { method: "POST", headers: auth ? { authorization: auth } : {} });
    expect((await cronPost(cron("Bearer anything"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "cron-test-value");
    expect((await cronPost(cron())).status).toBe(401);
    expect((await cronPost(cron("Bearer wrong"))).status).toBe(401);
    expect((await cronGet(cron())).status).toBe(401);

    vi.stubEnv("EXA_API_KEY", "exa-test-value");
    const response = await healthGet(new Request("http://localhost/api/health"));
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const secret of [SECRET, "cron-test-value", "exa-test-value"]) expect(text).not.toContain(secret);
    const health = JSON.parse(text);
    expect(health).toMatchObject({ status: "ok", db: { reachable: true }, brain: { valid: true, validFiles: 6 }, liveSend: false });
    expect(health.integrations).toMatchObject({ exaConfigured: true, webhookSecretConfigured: true, cronSecretConfigured: true });
    expect(Object.values(health.integrations).every((v) => typeof v === "boolean")).toBe(true);

    const ok = await cronPost(cron("Bearer cron-test-value"));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: "completed", emailsSent: 0 });
    expect(mondayRunDoneThisWeek(repo)).toBe(true);
    expect(await (await cronPost(cron("Bearer cron-test-value"))).json()).toEqual({ status: "already_ran" });
  });
});

describe("production rules", () => {
  it("verifies plain, prefixed and timestamped signatures", () => {
    const hex = createHmac("sha256", SECRET).update("body").digest("hex");
    expect(verifyExaSignature("body", hex, SECRET)).toBe(true);
    expect(verifyExaSignature("body", `sha256=${hex}`, SECRET)).toBe(true);
    expect(verifyExaSignature("body", "sha256=abc", SECRET)).toBe(false);
    expect(verifyExaSignature("body", signExaPayload("body", SECRET, new Date(Date.now() - 600_000)), SECRET)).toBe(false);
    expect(verifyCronSecret("Bearer s3cret", "s3cret")).toBe(true);
    expect(verifyCronSecret("s3cret", "s3cret")).toBe(false);
  });

  it("applies suppression first and reads Exa monitor events", () => {
    repo.addSuppression({ type: "domain", value: "nova-vault.example", reason: "test", addedBy: "test" }, ctx);
    const event = {
      id: "event_1",
      object: "event",
      type: "monitor.run.completed",
      data: { status: "completed", metadata: { domain: "orbit.example", company_name: "Orbit", signal_type: "security_hiring" }, output: { results: [{ title: "Orbit is hiring a security engineer", url: "https://news.example/orbit", publishedDate: `${today()}T00:00:00.000Z` }], content: "text" } },
    };
    const body = JSON.stringify(event);
    expect(processExaMonitorWebhook(body, signExaPayload(body, SECRET), { repo, secret: SECRET, brainDir: dir })).toMatchObject({ signalsCreated: 1 });
    expect(repo.getAccountByDomain("orbit.example")).not.toBeNull();

    const blocked = JSON.stringify({ delivery_key: "b1", signals: [signal({ source_url: "" })] });
    expect(processExaMonitorWebhook(blocked, signExaPayload(blocked, SECRET), { repo, secret: SECRET, brainDir: dir })).toMatchObject({ suppressed: 1, signalsCreated: 0 });
    expect(events("webhook.signal").at(-1)?.outcome).toBe("suppressed");

    const lifecycle = JSON.stringify({ id: "event_2", object: "event", type: "monitor.created", data: {} });
    expect(processExaMonitorWebhook(lifecycle, signExaPayload(lifecycle, SECRET), { repo, secret: SECRET, brainDir: dir })).toMatchObject({ httpStatus: 200, itemsReceived: 0 });
  });

  it("caps live enrichment and skips it in dry runs", async () => {
    const account = repo.createAccount({ name: "Nova Vault", website: "nova-vault.example", segment: "web3", sourceUrl: "https://blog.nova-vault.example/mainnet", sourceDate: today() }, ctx).record!;
    repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: "Nova Vault announced its mainnet launch", sourceUrl: "https://blog.nova-vault.example/mainnet", signalDate: today(), evidenceKind: "first_hand" }, ctx);
    const providers = getFixtureEnrichmentProviders();
    const find = vi.spyOn(providers.people, "findPeople");
    await loop({ enrichmentProviders: providers });
    expect(find).not.toHaveBeenCalled();
    const live = await loop({ dryRun: false, enrichmentProviders: providers, maxEnrichments: 1 });
    expect(live.funnel).toMatchObject({ enriched: 1, enrichmentsUsed: 1, queued: 1 });
    expect(repo.listSends()).toHaveLength(0);
  });

  it("aggregates sends, bounces and replies", async () => {
    seedMondayFixtures(repo, "test");
    await loop({ maxDrafts: 2 });
    const [a, b] = repo.listDrafts();
    for (const d of [a, b]) {
      expect(approveDraft(d.id, { approverName: "Ujjwal Dubey" }, { repo, brainDir: dir }).ok).toBe(true);
      await sendApprovedDraft(d.id, { repo, actor: "test", brainDir: dir, env: { ENABLE_LIVE_SEND: "false" } });
    }
    logReply(repo.getSendForDraft(a.id)!.id, { outcome: "hard_bounce" }, { repo, actor: "test" });
    logReply(repo.getSendForDraft(b.id)!.id, { outcome: "positive_meeting" }, { repo, actor: "test" });
    expect(computeAndSaveWeeklyMetrics(undefined, { repo })).toMatchObject({ sendsCount: 2, hardBouncesCount: 1, bounceRate: 0.5, repliesCount: 1, meetingsCount: 1, draftsQueued: 2 });
  });

  it("enforces week and delivery constraints in SQLite", () => {
    expect(isoWeekStart(new Date("2026-12-29T10:00:00Z"))).toBe("2026-12-28");
    expect(isoWeekStart(new Date("2027-01-03T23:59:59Z"))).toBe("2026-12-28");
    expect(() => computeAndSaveWeeklyMetrics("2026-12-29", { repo })).toThrow();
    computeAndSaveWeeklyMetrics("2026-12-28", { repo });
    const db = new Database(dbPath);
    try {
      expect(() => db.prepare("UPDATE weekly_metrics SET bounce_rate = 2").run()).toThrow();
      expect(() => db.prepare("DELETE FROM weekly_metrics").run()).toThrow();
      const insert = db.prepare("INSERT INTO webhook_deliveries (delivery_key, status, received_at) VALUES ('k', 'processed', '2026-12-29T00:00:00.000Z')");
      insert.run();
      expect(() => insert.run()).toThrow();
    } finally {
      db.close();
    }
  });

  it("reports degraded health for an invalid brain file", () => {
    fs.writeFileSync(path.join(dir, "icp.md"), "broken");
    expect(checkHealth({ repo, brainDir: dir, env: {} })).toMatchObject({ status: "degraded", brain: { valid: false, invalidFiles: ["icp.md"] } });
  });
});
