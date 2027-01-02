import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as meGet } from "../src/app/api/auth/me/route";
import { GET as healthGet } from "../src/app/api/health/route";
import { handleInboundRequest } from "../src/lib/inbound/http";
import { logoutUser } from "../src/lib/auth/service";
import { POST as webhookPost } from "../src/app/api/webhooks/exa-monitor/route";
import { proxy } from "../src/proxy";
import { loginUser, signupUser } from "../src/lib/auth/service";
import { assertWorkspaceAccess, getSessionFromCookies, hashSessionToken } from "../src/lib/auth/session";
import { hashPassword } from "../src/lib/auth/password";
import { checkWorkspacePlanQuota, setWorkspacePlan } from "../src/lib/billing/plans";
import { openStore, type Repository, type Store } from "../src/lib/db";
import * as sqliteSchema from "../src/lib/db/schema";
import * as pgSchema from "../src/lib/db/schema.pg";
import { exportedTableNames } from "../src/lib/db/schema-tables";
import { signExaPayload } from "../src/lib/production/signature";
import { createWorkspaceWithBrain } from "../src/lib/workspace/service";
import { runWithWorkspace } from "../src/lib/workspace/context";
import { copyTestBrain, ctx } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
const g = globalThis as typeof globalThis & { __gtmStore?: Store };
const SECRET = "whsec-auth-test";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-auth-"));
  copyTestBrain(dir);
  store = openStore(path.join(dir, "test.db"));
  repo = store.repo;
  g.__gtmStore = store;
  vi.stubEnv("AUTH_ENABLED", "true");
  vi.stubEnv("GTM_BRAIN_DIR", dir);
  vi.stubEnv("EXA_MONITOR_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("ENABLE_LIVE_SEND", "false");
});

afterEach(() => {
  delete g.__gtmStore;
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("example 1: signup, login and hashed session", () => {
  it("stores a scrypt hash and a session token hash only", async () => {
    const session = await signupUser({ name: "Alice", email: "Alice@Alpha.example", password: "strongpassword123" }, { repo, brainRoot: dir });
    const stored = repo.getUserByEmail("alice@alpha.example");
    expect(stored?.passwordHash.includes("strongpassword123")).toBe(false);
    expect(stored?.passwordHash.startsWith("scrypt$")).toBe(true);
    expect(hashPassword("strongpassword123")).not.toContain("strongpassword123");

    await expect(loginUser({ email: "alice@alpha.example", password: "wrong-password" }, { repo })).rejects.toThrow("Invalid email or password");
    const loggedIn = await loginUser({ email: " alice@alpha.example ", password: "strongpassword123" }, { repo });
    const rows = repo.listSessions();
    expect(rows.some((row) => row.tokenHash === loggedIn.token)).toBe(false);
    expect(rows.some((row) => row.tokenHash === hashSessionToken(loggedIn.token))).toBe(true);
    const resolved = await getSessionFromCookies({ repo });
    expect(resolved?.user.email).toBe("alice@alpha.example");
    expect(resolved?.user.name).toBe("Alice");
    expect(session.user.id).toBe(loggedIn.user.id);
  });
});

describe("example 2: cross-tenant workspace isolation", () => {
  it("rejects Bob on workspace-a and logs workspace_access_denied", async () => {
    const alice = await signupUser({ name: "Alice", email: "alice@alpha.example", password: "strongpassword123" }, { repo, brainRoot: dir });
    createWorkspaceWithBrain(
      {
        slug: "workspace-a",
        name: "Workspace A",
        productName: "Alpha",
        productUrl: "https://alpha.example",
        tagline: "Alpha workspace",
        icpSegments: "b2b",
        alternatives: "sheets",
      },
      { repo, actor: "alice", brainRoot: dir, switchActive: false },
    );
    repo.insertWorkspaceMember({ workspaceId: "workspace-a", userId: alice.user.id, role: "owner" }, { actor: "alice" });

    const bob = await signupUser({ name: "Bob", email: "bob@beta.example", password: "strongpassword123" }, { repo, brainRoot: dir });
    createWorkspaceWithBrain(
      {
        slug: "workspace-b",
        name: "Workspace B",
        productName: "Beta",
        productUrl: "https://beta.example",
        tagline: "Beta workspace",
        icpSegments: "b2b",
        alternatives: "sheets",
      },
      { repo, actor: "bob", brainRoot: dir, switchActive: false },
    );
    repo.insertWorkspaceMember({ workspaceId: "workspace-b", userId: bob.user.id, role: "owner" }, { actor: "bob" });

    runWithWorkspace("workspace-a", () => {
      repo.createAccount({ name: "Secret Co", website: "secret.example", segment: "web3", sourceUrl: "https://secret.example", sourceDate: "2026-12-22" }, ctx);
    });

    expect(() => assertWorkspaceAccess(bob.user.id, "workspace-a", { repo })).toThrow(/Forbidden/);
    const leaked = runWithWorkspace("workspace-b", () => repo.listAccounts());
    expect(leaked.some((account) => account.domain === "secret.example")).toBe(false);
    const denied = runWithWorkspace("workspace-a", () => repo.listAllEvents().filter((event) => event.action === "workspace_access_denied"));
    expect(denied.length).toBeGreaterThan(0);
  });
});

describe("example 3: public vs protected routes", () => {
  it("redirects the dashboard, 401s private API, and keeps public routes open", async () => {
    await logoutUser({ repo });
    const dash = proxy(new NextRequest("http://localhost/"));
    expect(dash.status).toBe(307);
    expect(dash.headers.get("location")).toContain("/login");

    const me = await meGet();
    expect(me.status).toBe(401);

    const inbound = await handleInboundRequest(
      new Request("http://localhost/api/inbound", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "cto@nova-vault.example" }),
      }),
      () => undefined,
    );
    expect(inbound.status).toBeLessThan(500);

    const health = await healthGet(new Request("http://localhost/api/health"));
    expect(health.status).toBe(200);
    expect((await health.json()).authEnabled).toBe(true);

    const payload = JSON.stringify({
      id: "evt_auth_1",
      signals: [
        {
          domain: "nova-vault.example",
          company_name: "Nova Vault",
          signal_type: "launch_or_funding",
          description: "Nova Vault launched a public testnet for builders",
          source_url: "https://nova-vault.example/blog/testnet",
          signal_date: "2026-12-20",
          evidence_kind: "first_hand",
        },
      ],
    });
    const webhook = await webhookPost(
      new Request("http://localhost/api/webhooks/exa-monitor", {
        method: "POST",
        headers: { "exa-signature": signExaPayload(payload, SECRET), "content-type": "application/json" },
        body: payload,
      }),
    );
    expect(webhook.status).toBe(200);
  });
});

describe("example 4: free plan quotas", () => {
  it("blocks the 26th enrichment and live send until upgraded", async () => {
    setWorkspacePlan("default", "free", { repo, actor: "test" });
    const account = repo.createAccount({ name: "Quota Co", website: "quota.example", segment: "web3", sourceUrl: "https://quota.example", sourceDate: "2026-12-22" }, ctx).record!;
    const run = repo.startRun("enrichment", ctx, { target: "quota.example" });
    for (let i = 0; i < 25; i++) {
      repo.recordAttempt(
        { accountId: account.id, personId: null, stage: "people_discovery", providerName: "fixture", status: "miss", resultSummary: `attempt ${i + 1}` },
        { actor: "test", runId: run.id },
      );
    }
    const blocked = checkWorkspacePlanQuota("default", "enrichment", { repo, actor: "test" });
    expect(blocked).toMatchObject({ ok: false, code: "plan_quota_exceeded" });
    const live = checkWorkspacePlanQuota("default", "send", { repo, actor: "test" });
    expect(live).toMatchObject({ ok: false, code: "plan_live_send_disabled" });

    setWorkspacePlan("default", "byok_pro", { repo, actor: "test" });
    expect(checkWorkspacePlanQuota("default", "enrichment", { repo, actor: "test" }).ok).toBe(true);
    expect(checkWorkspacePlanQuota("default", "send", { repo, actor: "test" }).ok).toBe(true);
  });
});

describe("example 5: schema parity", () => {
  it("keeps users, sessions, workspace_members and workspace_plans on both dialects", () => {
    const sqliteTables = exportedTableNames(sqliteSchema as unknown as Record<string, unknown>);
    const pgTables = exportedTableNames(pgSchema as unknown as Record<string, unknown>);
    expect(pgTables).toEqual(sqliteTables);
    for (const table of ["users", "sessions", "workspace_members", "workspace_plans"]) {
      expect(sqliteTables).toContain(table);
    }
  });
});
