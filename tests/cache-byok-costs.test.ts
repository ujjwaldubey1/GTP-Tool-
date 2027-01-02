import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Repository, Store } from "../src/lib/db";
import { getCachedLookup } from "../src/lib/cache/enrichment-cache";
import { COST_RATES } from "../src/lib/costs/rates";
import { getWorkspaceCostSummary, recordApiUsage } from "../src/lib/costs/tracker";
import { guardedVerifyEmail } from "../src/lib/enrichment/guarded";
import { preVerifyEmail, type DnsResolver } from "../src/lib/enrichment/prefilter";
import { checkHealth } from "../src/lib/production/health";
import type { EmailVerifierProvider } from "../src/lib/providers/enrichment-types";
import {
  decryptSecret,
  getWorkspaceSecret,
  isEncryptionConfigured,
  listWorkspaceSecretStatuses,
  saveWorkspaceSecret,
} from "../src/lib/security/crypto";
import { runWithWorkspace } from "../src/lib/workspace/context";
import { ctx, memoryStore } from "./helpers";

const ENC_KEY = "a".repeat(64);
const HUNTER_SECRET = "hunter_secret_9876";

let store: Store;
let repo: Repository;
const previousKey = process.env.APP_ENCRYPTION_KEY;

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
  process.env.APP_ENCRYPTION_KEY = ENC_KEY;
});

afterEach(() => {
  store.close();
  if (previousKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
  else process.env.APP_ENCRYPTION_KEY = previousKey;
});

function dnsError(code: string): DnsResolver {
  return async () => {
    throw Object.assign(new Error(code), { code });
  };
}

class CountingVerifier implements EmailVerifierProvider {
  readonly name = "zerobounce";
  calls = 0;
  async verifyEmail() {
    this.calls++;
    return { status: "valid" as const, raw: { result: "valid" } };
  }
}

function seedWorkspace(id: string) {
  const now = "2026-12-30T00:00:00.000Z";
  repo.createWorkspace(
    {
      id,
      slug: id,
      name: id,
      productName: "GTM Agent",
      productUrl: null,
      tagline: null,
      doNotPitch: [],
      defaultOwner: null,
      onboardingCompleted: false,
      createdAt: now,
      updatedAt: now,
    },
    ctx,
  );
}

describe("example 1: free pre-filter drops disposable and no-MX emails", () => {
  it("rejects mailinator and a domain with no MX without calling the paid verifier", async () => {
    const verifier = new CountingVerifier();
    const dns: DnsResolver = async (domain) => {
      if (domain === "no-mx-domain.example") throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
      return [{ exchange: "mx.good-domain.example", priority: 10 }];
    };

    const disposable = await preVerifyEmail("user@mailinator.com", { dnsResolver: dns });
    const noMx = await preVerifyEmail("cto@no-mx-domain.example", { dnsResolver: dns });
    expect(disposable).toMatchObject({ decision: "FAIL_DISPOSABLE", status: "invalid", drop: true });
    expect(noMx).toMatchObject({ decision: "FAIL_NO_MX", status: "invalid", drop: true });

    const first = await guardedVerifyEmail(verifier, "user@mailinator.com", { repo, dnsResolver: dns, dryRun: false, actor: "test" });
    const second = await guardedVerifyEmail(verifier, "cto@no-mx-domain.example", { repo, dnsResolver: dns, dryRun: false, actor: "test" });
    expect(first.status).toBe("invalid");
    expect(second.status).toBe("invalid");
    expect(verifier.calls).toBe(0);

    const logs = repo.listApiUsageLogs();
    expect(logs).toHaveLength(2);
    expect(logs.every((row) => row.outcome === "prefilter_saved" && row.savedCostUsd > 0)).toBe(true);
    expect(logs.every((row) => row.estimatedCostUsd === 0)).toBe(true);
  });
});

describe("example 2: DNS timeout fails open", () => {
  it("treats ETIMEOUT as inconclusive and still calls the verifier", async () => {
    const verifier = new CountingVerifier();
    const gate = await preVerifyEmail("alice@good-domain.example", { dnsResolver: dnsError("ETIMEOUT") });
    expect(gate).toMatchObject({ decision: "INCONCLUSIVE", drop: false, reason: "prefilter_dns_timeout" });

    const result = await guardedVerifyEmail(verifier, "alice@good-domain.example", {
      repo,
      dnsResolver: dnsError("ETIMEOUT"),
      dryRun: false,
      actor: "test",
    });
    expect(result.status).toBe("valid");
    expect(verifier.calls).toBe(1);
    expect(repo.listAllEvents().some((event) => event.action === "prefilter_dns_timeout")).toBe(true);
  });
});

describe("example 3: 30-day verification cache", () => {
  it("returns the cached verdict on the second call and refreshes after TTL or forceRefresh", async () => {
    const verifier = new CountingVerifier();
    const dns: DnsResolver = async () => [{ exchange: "mx.good-domain.example", priority: 10 }];
    const now = new Date("2026-12-30T12:00:00.000Z");
    const opts = { repo, dnsResolver: dns, dryRun: false, actor: "test", now };

    const first = await guardedVerifyEmail(verifier, "alice@good-domain.example", opts);
    const second = await guardedVerifyEmail(verifier, "alice@good-domain.example", opts);
    expect(first.status).toBe("valid");
    expect(second).toMatchObject({ status: "valid", cached: true });
    expect(verifier.calls).toBe(1);

    const hit = repo.listApiUsageLogs().find((row) => row.outcome === "cache_hit");
    expect(hit?.savedCostUsd).toBe(COST_RATES.zerobounce_verify);
    expect(getCachedLookup(repo, "email_verify", "alice@good-domain.example", { now }).hit).toBe(true);

    const later = new Date("2027-01-30T12:00:00.000Z");
    await guardedVerifyEmail(verifier, "alice@good-domain.example", { ...opts, now: later });
    expect(verifier.calls).toBe(2);

    await guardedVerifyEmail(verifier, "alice@good-domain.example", { ...opts, now: later, forceRefresh: true });
    expect(verifier.calls).toBe(3);
  });
});

describe("example 4: encrypted BYOK secrets", () => {
  it("stores ciphertext only, decrypts cleanly, and refuses plaintext when the encryption key is missing", () => {
    seedWorkspace("acme-devtools");
    runWithWorkspace("acme-devtools", () => {
      const saved = saveWorkspaceSecret("acme-devtools", "HUNTER_API_KEY", HUNTER_SECRET, { repo, env: process.env, actor: "test" });
      expect(saved).toMatchObject({ configured: true, source: "byok", last4: "9876" });

      const row = repo.getWorkspaceSecretRow("acme-devtools", "HUNTER_API_KEY");
      expect(row).not.toBeNull();
      expect(row!.encryptedValue).not.toContain(HUNTER_SECRET);
      expect(JSON.stringify(row)).not.toContain(HUNTER_SECRET);
      expect(decryptSecret(row!.encryptedValue)).toBe(HUNTER_SECRET);
      expect(getWorkspaceSecret("acme-devtools", "HUNTER_API_KEY", { repo, env: process.env })).toBe(HUNTER_SECRET);

      const statuses = listWorkspaceSecretStatuses("acme-devtools", { repo, env: process.env });
      expect(statuses.find((item) => item.keyName === "HUNTER_API_KEY")).toMatchObject({ configured: true, source: "byok", last4: "9876" });
      expect(JSON.stringify(statuses)).not.toContain(HUNTER_SECRET);
    });

    const previous = process.env.APP_ENCRYPTION_KEY;
    delete process.env.APP_ENCRYPTION_KEY;
    expect(isEncryptionConfigured()).toBe(false);
    expect(() => saveWorkspaceSecret("acme-devtools", "HUNTER_API_KEY", HUNTER_SECRET, { repo, env: process.env, actor: "test" })).toThrow(/APP_ENCRYPTION_KEY/);
    process.env.APP_ENCRYPTION_KEY = previous;
  });
});

describe("example 5: spend and savings summary", () => {
  it("returns exact spend, savings, cache hit rate and per-provider totals without leaking secrets", async () => {
    const verifier = new CountingVerifier();
    const dns: DnsResolver = async (domain) => {
      if (domain === "no-mx-domain.example") throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
      return [{ exchange: "mx.good-domain.example", priority: 10 }];
    };
    const now = new Date("2026-12-30T12:00:00.000Z");

    await guardedVerifyEmail(verifier, "alice@good-domain.example", { repo, dnsResolver: dns, dryRun: false, actor: "test", now });
    await guardedVerifyEmail(verifier, "alice@good-domain.example", { repo, dnsResolver: dns, dryRun: false, actor: "test", now });
    await guardedVerifyEmail(verifier, "cto@no-mx-domain.example", { repo, dnsResolver: dns, dryRun: false, actor: "test", now });
    recordApiUsage(repo, { provider: "exa", operation: "domain_signals", outcome: "paid_call", estimatedCostUsd: COST_RATES.exa_search_deep, actor: "test" });

    const summary = getWorkspaceCostSummary(repo);
    expect(summary.estimatedCostUsd).toBe(COST_RATES.zerobounce_verify + COST_RATES.exa_search_deep);
    expect(summary.savedCostUsd).toBe(COST_RATES.zerobounce_verify + COST_RATES.zerobounce_verify);
    expect(summary.cacheHitRate).toBe(1 / 3);
    expect(summary.byProvider.find((row) => row.provider === "zerobounce")).toMatchObject({
      estimatedCostUsd: COST_RATES.zerobounce_verify,
      savedCostUsd: COST_RATES.zerobounce_verify * 2,
      paidCalls: 1,
      cacheHits: 1,
      prefilterSaved: 1,
    });
    expect(summary.byProvider.find((row) => row.provider === "exa")).toMatchObject({ estimatedCostUsd: COST_RATES.exa_search_deep, paidCalls: 1 });

    const health = checkHealth({ repo, env: { APP_ENCRYPTION_KEY: ENC_KEY } });
    expect(health.encryptionConfigured).toBe(true);
    expect(JSON.stringify(summary)).not.toContain(HUNTER_SECRET);
    expect(JSON.stringify(health)).not.toContain(HUNTER_SECRET);
  });
});
