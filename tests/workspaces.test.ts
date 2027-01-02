import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadBrain } from "../src/lib/brain/loader";
import { validateDraft } from "../src/lib/drafting/validator";
import type { ResearchBrief } from "../src/lib/drafting/types";
import type { Repository, Store } from "../src/lib/db";
import { runWithWorkspace } from "../src/lib/workspace/context";
import { completeProductOnboarding, createWorkspaceWithBrain, WorkspaceError } from "../src/lib/workspace/service";
import { ctx, exampleAccount, memoryStore } from "./helpers";

let store: Store;
let repo: Repository;
const workspacesDir = path.join(process.cwd(), "gtm-brain", "workspaces");
const createdSlugs = ["acme-devtools", "beta-fintech"];

function cleanupBrainDirs() {
  for (const slug of createdSlugs) fs.rmSync(path.join(workspacesDir, slug), { recursive: true, force: true });
}

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
  cleanupBrainDirs();
});

afterEach(() => {
  store.close();
  cleanupBrainDirs();
});

const base = {
  productUrl: "https://acme-devtools.example",
  tagline: "Ship internal tools without a six-week setup.",
  icpSegments: "devtools, platform teams",
  alternatives: "Spreadsheets, Internal scripts",
};

function create(slug: string, extra: Record<string, unknown> = {}) {
  return createWorkspaceWithBrain(
    {
      slug,
      name: slug,
      productName: slug === "beta-fintech" ? "Beta Fintech" : "Acme Devtools",
      productUrl: slug === "beta-fintech" ? "https://beta-fintech.example" : base.productUrl,
      tagline: base.tagline,
      icpSegments: base.icpSegments,
      alternatives: base.alternatives,
      doNotPitch: extra.doNotPitch as string[] | undefined,
      proofs: extra.proofs as { claim: string; url: string }[] | undefined,
      suppressionDomains: extra.suppressionDomains as string[] | undefined,
    },
    { repo, actor: "test", switchActive: false },
  );
}

describe("example 1: workspace isolation", () => {
  it("keeps accounts and suppression inside each workspace", () => {
    create("acme-devtools");
    create("beta-fintech");

    runWithWorkspace("acme-devtools", () => {
      const created = repo.createAccount({ ...exampleAccount, name: "Shared Prospect", website: "shared-prospect.example" }, ctx);
      expect(created.outcome).toBe("created");
    });
    runWithWorkspace("beta-fintech", () => {
      const suppressed = repo.addSuppression({ type: "domain", value: "shared-prospect.example", reason: "competitor", addedBy: "test" }, ctx);
      expect(suppressed.outcome).toBe("created");
      const blocked = repo.createAccount({ ...exampleAccount, name: "Shared Prospect", website: "shared-prospect.example" }, ctx);
      expect(blocked.outcome).toBe("suppressed");
    });

    runWithWorkspace("acme-devtools", () => {
      expect(repo.listAccounts()).toHaveLength(1);
      expect(repo.listAccounts()[0].domain).toBe("shared-prospect.example");
      expect(repo.listSuppression()).toHaveLength(0);
      expect(repo.getStats().accounts).toBe(1);
    });
    runWithWorkspace("beta-fintech", () => {
      expect(repo.listAccounts()).toHaveLength(0);
      expect(repo.listSuppression()).toHaveLength(1);
      expect(repo.getStats().accounts).toBe(0);
      expect(repo.getStats().suppressed).toBe(1);
    });
    expect(repo.listAccounts()).toHaveLength(0);
  });
});

describe("example 2: generated brain files", () => {
  it("writes six valid files with a verified URL and a TODO slot", () => {
    create("acme-devtools", {
      doNotPitch: ["Quantum Beta", "Cloud v2"],
      proofs: [{ claim: "Acme Devtools publishes independent benchmarks.", url: "https://acme-devtools.example/benchmarks" }],
    });
    const dir = path.join(workspacesDir, "acme-devtools");
    expect(fs.readdirSync(dir).sort()).toEqual(["icp.md", "personas.md", "proof.md", "signals.md", "suppression.md", "voice.md"]);
    const brain = loadBrain("acme-devtools");
    expect(brain.proof.proof.some((p) => p.status === "verified" && "url" in p && p.url === "https://acme-devtools.example/benchmarks")).toBe(true);
    expect(brain.proof.proof.some((p) => p.status === "todo" && p.claim.includes("TODO"))).toBe(true);
    expect(fs.readFileSync(path.join(dir, "proof.md"), "utf8")).toContain("https://acme-devtools.example/benchmarks");
    expect(fs.readFileSync(path.join(dir, "proof.md"), "utf8")).toContain("TODO");
    expect(brain.voice.never_pitch).toEqual(expect.arrayContaining(["Quantum Beta", "Cloud v2"]));
  });
});

describe("example 3: dynamic do-not-pitch", () => {
  it("rejects a draft that names a workspace do-not-pitch term", () => {
    create("acme-devtools", {
      doNotPitch: ["Quantum Beta", "Cloud v2"],
      proofs: [{ claim: "Acme Devtools publishes independent benchmarks.", url: "https://acme-devtools.example/benchmarks" }],
    });
    const brain = loadBrain("acme-devtools");
    const brief: ResearchBrief = {
      company: { id: 1, name: "Shared Prospect", domain: "shared-prospect.example", segment: "devtools", offer: "Acme Devtools" },
      contact: { id: 1, name: "Ada", title: "CTO", sourceUrl: "https://shared-prospect.example/team" },
      persona: { id: "founder", title: "Founder / CEO", caresAbout: ["time to value"], matched: true, matchedKeyword: "cto" },
      signal: {
        id: 1,
        type: "launch_or_funding",
        description: "launched a public API",
        date: "2026-12-20",
        sourceUrl: "https://news.example/launch",
        whyNow: "launch",
      },
      proof: { id: "proof_1", claim: "Acme Devtools publishes independent benchmarks.", url: "https://acme-devtools.example/benchmarks", reason: "live" },
      voice: { maxWords: 54, maxSentences: 3, tone: ["plain English"], bannedPhrases: ["hope you're well"], neverPitch: ["Quantum Beta", "Cloud v2"] },
      brainVersion: brain.version,
    };
    const result = validateDraft(
      {
        subject: "Shared Prospect launch",
        body: "Shared Prospect launched a public API on 2026-12-20 https://news.example/launch. Quantum Beta can help. Want the notes?",
        citedSignalUrl: "https://news.example/launch",
        citedProofUrl: "https://acme-devtools.example/benchmarks",
      },
      brief,
      brain,
    );
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.id)).toContain("do_not_pitch_violation");
    expect(fs.readFileSync(path.join(process.cwd(), "src/lib/drafting/validator.ts"), "utf8")).not.toMatch(/Site Guard|Agent Shield|Ops Hub|Knox Labs/);
  });
});

describe("example 4: invalid workspace slugs", () => {
  it("rejects path traversal and the reserved default slug without writing files", () => {
    expect(() => create("../etc/passwd")).toThrow(WorkspaceError);
    expect(() => create("default")).toThrow(WorkspaceError);
    expect(fs.existsSync(path.join(workspacesDir, "..", "etc"))).toBe(false);
    expect(createdSlugs.every((slug) => !fs.existsSync(path.join(workspacesDir, slug)))).toBe(true);
    expect(repo.listWorkspaces().map((w) => w.slug)).toEqual(["default"]);
  });
});

describe("example 5: default workspace compatibility", () => {
  it("keeps default queries working without an explicit workspaceId", () => {
    const created = repo.createAccount(exampleAccount, ctx);
    expect(created.outcome).toBe("created");
    expect(repo.listAccounts()).toHaveLength(1);
    expect(repo.getAccountByDomain("example-protocol.example")?.workspaceId).toBe("default");
    expect(repo.getWorkspace("default")).toMatchObject({ slug: "default", productName: "GTM Agent", name: "Default Workspace" });
  });
});

describe("example 6: product onboarding stays on the active workspace", () => {
  it("updates the named workspace and leaves default unconfigured", () => {
    create("acme-devtools");
    const updated = runWithWorkspace("acme-devtools", () =>
      completeProductOnboarding(
        {
          slug: "acme-devtools",
          name: "Acme Devtools",
          productName: "Acme Devtools",
          productUrl: "https://acme-devtools.example",
          tagline: "Ship internal tools without a six-week setup.",
          icpSegments: "devtools, platform teams",
          alternatives: "Spreadsheets, Internal scripts",
          proofs: [{ claim: "Acme Devtools publishes independent benchmarks.", url: "https://acme-devtools.example/benchmarks" }],
        },
        { repo, actor: "test", workspaceId: "acme-devtools" },
      ),
    );
    expect(updated).toMatchObject({ slug: "acme-devtools", productName: "Acme Devtools", onboardingCompleted: true });
    expect(repo.getWorkspace("default")).toMatchObject({ productName: "GTM Agent", onboardingCompleted: false });
    expect(repo.getBrainDocument("acme-devtools", "proof.md")?.content).toContain("https://acme-devtools.example/benchmarks");
    expect(repo.getBrainDocument("default", "proof.md")).toBeNull();
  });
});
