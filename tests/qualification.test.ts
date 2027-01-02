import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { diffLines } from "../src/lib/brain/diff";
import { brainDir, loadBrain, saveBrainFile, syncSuppressionFromBrain } from "../src/lib/brain/loader";

import { BRAIN_FILES, isProofUrl, parseBrainFile } from "../src/lib/brain/schemas";
import type { Repository, Store } from "../src/lib/db";
import { enrichAccountContacts } from "../src/lib/enrichment/waterfall";
import { MockEmailFinder } from "../src/lib/providers/email-finders";
import { MockEmailVerifier } from "../src/lib/providers/email-verifiers";
import { loadEnrichmentConfig } from "../src/lib/providers/enrichment";
import { MockPeopleProvider } from "../src/lib/providers/exa-people";
import { qualifyAccounts } from "../src/lib/qualification/engine";
import { seedQualificationFixtures } from "../src/lib/qualification/fixtures";
import { copyTestBrain, ctx, exampleAccount, memoryStore } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
const now = new Date("2026-12-29T12:00:00.000Z");

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-brain-"));
  copyTestBrain(dir);
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
const opts = () => ({ repo, actor: "test", dir });
const qualify = (ids?: number[]) => qualifyAccounts(ids, { repo, actor: "test", brainDir: dir, now });
const account = (domain: string, segment = "web3") => repo.createAccount({ ...exampleAccount, name: domain, website: domain, segment }, ctx).record!;
const actions = (action: string) => repo.listAllEvents().filter((e) => e.action === action);

describe("example 1: 25-account funnel", () => {
  it("assigns every account to exactly one stage", () => {
    const brain = loadBrain({ dir });
    const ids = seedQualificationFixtures(repo, brain.suppression, now, "test");
    const report = qualify(ids);
    const f = report.funnel;
    expect(f.total).toBe(25);
    expect(f.suppressed + f.disqualified + f.hold + f.shortlisted).toBe(25);
    expect(f.suppressed).toBeGreaterThanOrEqual(3);
    expect(f.disqualified).toBeGreaterThan(0);
    expect(f.shortlisted).toBeGreaterThan(0);

    const rules = brain.icp.disqualifiers.map((d) => `disqualifier ${d.id}: ${d.reason}`);
    for (const a of report.accounts) {
      if (a.status === "shortlisted") expect(a.score).toBeGreaterThanOrEqual(brain.icp.min_score);
      if (a.status === "disqualified") expect(rules.some((r) => a.reasons[0].startsWith(r))).toBe(true);
      expect(repo.getAccount(a.accountId)).toMatchObject({ qualificationStatus: a.status, qualificationScore: a.score, qualificationReasons: a.reasons });
    }
    expect(report.run).toMatchObject({ kind: "qualification", status: "completed" });
    expect(actions("account.qualify")).toHaveLength(25);
    expect(qualify(ids).funnel).toEqual(f);
  });
});

describe("example 2: suppression sync", () => {
  it("inserts once and suppresses before scoring", () => {
    const rival = account("rival-audit.example");
    repo.addSuppression({ type: "domain", value: "manual.example", reason: "added in UI", addedBy: "Ujjwal" }, ctx);
    const content = read("suppression.md").replace("entries:", "entries:\n  - type: domain\n    value: rival-audit.example\n    reason: competitor");
    expect(saveBrainFile("suppression.md", content, opts()).ok).toBe(true);

    expect(syncSuppressionFromBrain(opts()).added).toContain("rival-audit.example");
    const count = repo.listSuppression().length;
    expect(syncSuppressionFromBrain(opts()).added).toHaveLength(0);
    expect(repo.listSuppression()).toHaveLength(count);
    expect(repo.isDomainSuppressed("manual.example")).toBe(true);

    const [decision] = qualify([rival.id]).accounts;
    expect(decision).toMatchObject({ status: "suppressed", score: null });
  });
});

describe("example 3: enrichment gate", () => {
  const setup = () => {
    const a = account("shield-audits.example", "audit-firm");
    expect(qualify([a.id]).accounts[0].status).toBe("disqualified");
    const people = new MockPeopleProvider([{ name: "Alice", title: "CTO", profile_url: null, source_url: "https://shield-audits.example/team", checked_at: now.toISOString() }]);
    const finder = new MockEmailFinder("A", "alice@shield-audits.example");
    const verifier = new MockEmailVerifier("valid");
    const run = (extra = {}) =>
      enrichAccountContacts(a.id, { repo, actor: "test", brainDir: dir, caps: loadEnrichmentConfig({}).caps, providers: { people, finders: [finder], verifier, secrets: [], dryRun: true }, ...extra });
    return { a, run, calls: () => people.calls + finder.calls.length + verifier.calls.length };
  };

  it("blocks a disqualified account", async () => {
    const { run, calls } = setup();
    expect((await run({ operatorSelected: true })).status).toBe("rejected");
    expect(calls()).toBe(0);
    expect(actions("enrichment_blocked_unqualified")).toHaveLength(1);
  });

  it("logs an explicit override", async () => {
    const { run, calls } = setup();
    expect((await run({ operatorOverride: "manual review" })).status).toBe("ok");
    expect(calls()).toBe(3);
    expect(actions("enrichment_override")).toHaveLength(1);
  });

  it("never overrides suppression from the brain", async () => {
    const { run, calls } = setup();
    const content = read("suppression.md").replace("entries:", "entries:\n  - type: domain\n    value: shield-audits.example\n    reason: competitor");
    saveBrainFile("suppression.md", content, opts());
    expect((await run({ operatorOverride: "try" })).status).toBe("suppressed");
    expect(calls()).toBe(0);
  });
});

describe("example 4: safe brain saves", () => {
  it("rejects invalid frontmatter and path traversal", () => {
    const original = read("icp.md");
    const missingScore = original.replace(/^min_score:.*\r?\n/m, "");
    const badScore = original.replace(/^min_score:.*/m, "min_score: 500");
    const noDisqualifiers = original.replace(/disqualifiers:[\s\S]*?\r?\n---/, "---");
    for (const bad of [missingScore, badScore, noDisqualifiers, "no frontmatter"]) {
      expect(saveBrainFile("icp.md", bad, opts()).ok).toBe(false);
    }
    expect(saveBrainFile("../.env", original, opts()).ok).toBe(false);
    expect(saveBrainFile("gtm-brain/../../icp.md", original, opts()).ok).toBe(false);
    expect(read("icp.md")).toBe(original);
    expect(actions("brain_update_rejected")).toHaveLength(6);
    expect(fs.readdirSync(dir).sort()).toEqual([...BRAIN_FILES].sort());
  });

  it("saves valid edits and logs brain_updated", () => {
    const next = read("icp.md").replace(/^min_score:.*/m, "min_score: 70");
    expect(saveBrainFile("icp.md", next, opts())).toMatchObject({ ok: true, changed: true });
    expect(loadBrain({ dir }).icp.min_score).toBe(70);
    expect(actions("brain_updated")).toHaveLength(1);
    expect(saveBrainFile("icp.md", next.replace("70", "71"), { ...opts(), expectedHash: "stale" }).ok).toBe(false);
  });
});

describe("example 5: proof and voice", () => {
  it("loads verified proof and banned phrases", () => {
    const brain = loadBrain({ dir });
    const verified = brain.proof.proof.filter((p) => p.status === "verified");
    expect(verified.length).toBeGreaterThan(0);
    for (const p of verified) {
      expect(isProofUrl(p.url)).toBe(true);
      for (const product of brain.proof.coming_soon) expect(p.claim).not.toContain(product);
    }
    expect(brain.proof.proof.some((p) => p.status === "todo" && p.claim.includes("TODO (verify with founder before outbound)"))).toBe(true);
    expect(brain.voice.banned_phrases).toEqual(expect.arrayContaining(["hope you're well", "supercharge", "seamless", "game-changer", "synergy"]));
    const starter = loadBrain({ dir: path.join(process.cwd(), "gtm-brain") });
    expect(starter.proof.proof.filter((p) => p.status === "verified")).toHaveLength(0);
    expect(starter.proof.proof.some((p) => p.status === "todo" && p.claim.includes("TODO (configure your product in Onboarding"))).toBe(true);
  });

  it("rejects unverified proof URLs and coming-soon claims", () => {
    const proof = read("proof.md");
    expect(parseBrainFile("proof.md", proof.replace("url: https://example-mail.example/about", "url: http://example-mail.example/about")).ok).toBe(false);
    expect(parseBrainFile("proof.md", proof.replace("claim: Example Mail is a fictional", "claim: Site Guard is live and Example Mail is a fictional")).ok).toBe(false);
  });
});

describe("brain and diff", () => {
  it("has exactly six files", () => {
    expect(fs.readdirSync(brainDir()).filter((name) => name.endsWith(".md")).sort()).toEqual([...BRAIN_FILES].sort());
  });

  it("diffs lines", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc").map((l) => `${l.kind}:${l.text}`)).toEqual(["same:a", "removed:b", "added:x", "same:c"]);
  });
});
