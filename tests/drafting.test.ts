import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brainDir, loadBrain } from "../src/lib/brain/loader";
import { BRAIN_FILES } from "../src/lib/brain/schemas";
import type { Repository, Store } from "../src/lib/db";
import type { EmailVerificationStatus } from "../src/lib/domain/constants";
import { buildResearchBrief, selectPersona, selectProof, verifiedProofs } from "../src/lib/drafting/brief";
import { generateDraftForAccount, generateDraftsBatch } from "../src/lib/drafting/engine";
import { AnthropicDraftProvider, buildPrompt, DeterministicDraftProvider, getDraftProvider, loadDraftConfig, OpenAIDraftProvider, parseDraftOutput } from "../src/lib/drafting/providers";
import { countWords, splitSentences } from "../src/lib/drafting/text";
import type { DraftCandidate, DraftGeneratorProvider, DraftRequest, ResearchBrief } from "../src/lib/drafting/types";
import { validateDraft } from "../src/lib/drafting/validator";
import { ctx, memoryStore } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
const now = new Date("2026-12-29T12:00:00.000Z");

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-draft-"));
  for (const f of BRAIN_FILES) fs.copyFileSync(path.join(brainDir(), f), path.join(dir, f));
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function seed(domain = "nova-vault.example", opts: { email?: EmailVerificationStatus; signal?: boolean; status?: "shortlisted" | "hold"; name?: string } = {}) {
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const name = opts.name ?? "Nova Vault";
  const account = repo.createAccount({ name, website: domain, segment: "web3", sourceUrl, sourceDate: "2026-12-22" }, ctx).record!;
  const signal = opts.signal === false
    ? null
    : repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch`, sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" }, ctx).record!;
  const person = repo.createPerson(
    { accountId: account.id, name: "Alice Fixture", title: "CTO", email: `alice@${domain}`, emailVerificationStatus: opts.email ?? "valid", sourceUrl: `https://${domain}/team` },
    ctx,
  ).record!;
  const qualified = repo.recordQualification({ accountId: account.id, status: opts.status ?? "shortlisted", score: 90, reasons: ["test"] }, ctx).record!;
  return { account: qualified, person, signal };
}

function mockLlm(make: (req: DraftRequest, call: number) => Promise<DraftCandidate> | DraftCandidate) {
  const calls: DraftRequest[] = [];
  const provider: DraftGeneratorProvider = {
    name: "mock-llm",
    model: "mock-1",
    live: true,
    generate: async (req) => {
      calls.push(req);
      return make(req, calls.length);
    },
  };
  return { provider, calls };
}

const withBody = (brief: ResearchBrief, body: string): DraftCandidate => ({ subject: "Quick question", body, citedSignalUrl: brief.signal.sourceUrl, citedProofUrl: brief.proof.url });
const run = (accountId: number, provider: DraftGeneratorProvider = new DeterministicDraftProvider()) =>
  generateDraftForAccount(accountId, { repo, actor: "test", brainDir: dir, provider, now, maxDrafts: 10 });
const events = (action: string) => repo.listAllEvents().filter((e) => e.action === action);

function briefFor(s: ReturnType<typeof seed>) {
  const brain = loadBrain({ dir });
  const result = buildResearchBrief(s.account, s.person, s.signal, brain, { now });
  if (!result.ok) throw new Error(result.reason);
  return { brain, brief: result.brief };
}

describe("example 1: eligible contact", () => {
  it("saves a validated pending_review draft with an opportunity and event", async () => {
    const s = seed();
    const report = await run(s.account.id);
    const [o] = report.outcomes;
    expect(o.status).toBe("pending_review");
    const draft = repo.listDrafts()[0];
    expect(draft.status).toBe("pending_review");
    expect(draft.wordCount).toBeLessThanOrEqual(54);
    expect(draft.sentenceCount).toBe(3);
    expect(draft.citedSignalUrl).toBe("https://blog.nova-vault.example/mainnet");
    expect(draft.body).toContain(draft.citedSignalUrl!);
    expect(draft.body).toContain(draft.citedProofUrl!);
    expect(draft.validatorChecks!.every((c) => c.passed)).toBe(true);
    expect(draft.researchBrief!.persona.id).toBe("cto");
    expect(repo.listOpportunities()).toMatchObject([{ id: draft.opportunityId, personId: s.person.id, signalId: s.signal!.id }]);
    expect(events("draft.create")).toMatchObject([{ entityType: "draft", entityId: draft.id, outcome: "created", runId: report.run.id }]);
    expect(report.run).toMatchObject({ kind: "drafting", status: "completed", createdCount: 1 });
  });
});

describe("example 2: pre-draft gate", () => {
  it.each(["catch_all", "unknown", "unchecked", "invalid"] as const)("drops a %s email without calling the LLM", async (email) => {
    const s = seed("nova-vault.example", { email });
    const llm = mockLlm((r) => new DeterministicDraftProvider().generate(r));
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(o.status).toBe("dropped");
    expect(o.reason).toMatch(/^contact_not_eligible/);
    expect(llm.calls).toHaveLength(0);
    expect(repo.listOpportunities()).toHaveLength(0);
    expect(events("draft.drop")[0].details.gate).toBe("contact_not_eligible");
  });

  it("drops an account with no dated signal", async () => {
    const s = seed("nova-vault.example", { signal: false });
    const llm = mockLlm((r) => new DeterministicDraftProvider().generate(r));
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(o.reason).toMatch(/^no_link_no_signal/);
    expect(llm.calls).toHaveLength(0);
    expect(repo.listDrafts({ status: "dropped" })).toHaveLength(1);
  });

  it("drops suppressed, unshortlisted and proofless targets", async () => {
    const llm = mockLlm((r) => new DeterministicDraftProvider().generate(r));
    const held = seed("held.example", { status: "hold" });
    expect((await run(held.account.id, llm.provider)).outcomes[0].reason).toMatch(/^not_shortlisted/);

    const blocked = seed("blocked.example");
    repo.addSuppression({ type: "email", value: "alice@blocked.example", reason: "opt-out", addedBy: "test" }, ctx);
    expect((await run(blocked.account.id, llm.provider)).outcomes[0].reason).toMatch(/^suppressed/);

    fs.writeFileSync(path.join(dir, "proof.md"), '---\nproof:\n  - id: case_studies\n    status: todo\n    claim: "TODO (verify with founder before outbound)"\ncoming_soon: [Site Guard]\n---\n');
    const none = seed("none.example");
    expect((await run(none.account.id, llm.provider)).outcomes[0].reason).toMatch(/^no_verified_proof/);
    expect(llm.calls).toHaveLength(0);
  });

  it("does not duplicate a repeated gate drop", async () => {
    const s = seed("nova-vault.example", { email: "catch_all" });
    await run(s.account.id);
    await run(s.account.id);
    expect(repo.listDrafts()).toHaveLength(1);
    expect(events("draft.drop")).toHaveLength(2);
  });
});

describe("example 3: validator failures", () => {
  it("drops banned phrases and coming-soon products after one retry", async () => {
    const s = seed();
    const llm = mockLlm((r) => withBody(r.brief, "Hope you're well! We can supercharge your Site Guard..."));
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1].repair!.failures.map((f) => f.id)).toEqual(expect.arrayContaining(["banned_phrase", "coming_soon_product"]));
    expect(o.draft!.status).toBe("dropped");
    expect(o.draft!.dropReason).toContain("banned_phrase");
    expect(o.draft!.dropReason).toContain("coming_soon_product");
    expect(repo.listDrafts({ status: "pending_review" })).toHaveLength(0);
  });

  it("drops a 72-word, 5-sentence draft", async () => {
    const s = seed();
    const sentence = (n: number) => `${Array(n).fill("word").join(" ")}.`;
    const body = [15, 15, 14, 14, 14].map(sentence).join(" ");
    const llm = mockLlm((r) => withBody(r.brief, body));
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(o.validation).toMatchObject({ wordCount: 72, sentenceCount: 5, ok: false });
    expect(o.validation!.failures.map((f) => f.id)).toEqual(expect.arrayContaining(["word_count_exceeded", "sentence_count_exceeded"]));
    expect(llm.calls).toHaveLength(2);
    expect(o.draft!.status).toBe("dropped");
  });

  it("keeps a draft that passes after repair", async () => {
    const s = seed();
    const llm = mockLlm((r, n) => (n === 1 ? withBody(r.brief, "Hello.") : new DeterministicDraftProvider().generate(r)));
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(o.status).toBe("pending_review");
    expect(o.attempts).toBe(2);
  });

  it("logs provider errors as dropped drafts", async () => {
    const s = seed();
    const llm = mockLlm(() => {
      throw Object.assign(new Error("secret-key-123"), { status: 401 });
    });
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(o.draft!.dropReason).toBe("provider_error: provider returned HTTP 401");
    expect(JSON.stringify(repo.listAllEvents())).not.toContain("secret-key-123");
  });
});

describe("example 4: dedupe", () => {
  it("refuses a second draft for the same opportunity", async () => {
    const s = seed();
    await run(s.account.id);
    const llm = mockLlm((r) => new DeterministicDraftProvider().generate(r));
    const [o] = (await run(s.account.id, llm.provider)).outcomes;
    expect(o.reason).toMatch(/^duplicate_opportunity/);
    expect(llm.calls).toHaveLength(0);
    expect(repo.listDrafts()).toHaveLength(1);
    expect(events("draft.drop").at(-1)!.details.dropReason).toBe("duplicate_opportunity");
  });
});

describe("example 5: cap", () => {
  it("generates only MAX_DRAFTS_PER_RUN drafts", async () => {
    for (let i = 0; i < 5; i++) seed(`vault-${i}.example`, { name: `Vault ${"ABCDE"[i]}` });
    vi.stubEnv("MAX_DRAFTS_PER_RUN", "2");
    vi.stubEnv("DRAFT_PROVIDER", "dry-run");
    const report = await generateDraftsBatch(undefined, { repo, actor: "test", brainDir: dir, now });
    expect(report.generated).toBe(2);
    expect(repo.listDrafts({ status: "pending_review" })).toHaveLength(2);
    expect(report.outcomes.filter((o) => o.status === "skipped")).toHaveLength(3);
    expect(events("cap_reached")).toMatchObject([{ outcome: "held", details: { cap: 2, skipped: 3 } }]);
  });
});

describe("brief and validator rules", () => {
  it("never selects TODO proof", () => {
    const s = seed();
    const brain = loadBrain({ dir });
    expect(verifiedProofs(brain).map((p) => p.id)).not.toContain("case_studies");
    brain.proof.proof.push({ id: "sneaky", status: "verified", claim: "TODO confirm this", url: "https://www.knoxlabs.io/" });
    expect(verifiedProofs(brain).map((p) => p.id)).not.toContain("sneaky");
    const proof = selectProof(s.account, s.signal!, selectPersona(s.person, brain), brain)!;
    expect(proof.claim).not.toMatch(/TODO/);
  });

  it("matches personas by title keyword", () => {
    const brain = loadBrain({ dir });
    expect(selectPersona({ title: "Co-Founder & CEO" }, brain).id).toBe("founder");
    expect(selectPersona({ title: "Head of Security" }, brain).id).toBe("security_lead");
    expect(selectPersona({ title: "Designer" }, brain).matched).toBe(false);
  });

  it("counts URLs as one word and ignores dots inside them", () => {
    expect(countWords("See https://a.example/x/y?z=1 today.")).toBe(3);
    expect(splitSentences("See https://a.example/x. Then nova.example ships.")).toHaveLength(2);
  });

  it("rejects generic, invented and uncited drafts", async () => {
    const { brain, brief } = briefFor(seed());
    const good = await new DeterministicDraftProvider().generate({ brief });
    const ids = (c: DraftCandidate) => validateDraft(c, brief, brain).failures.map((f) => f.id);
    expect(ids(good)).toEqual([]);
    expect(ids({ ...good, body: good.body.replaceAll("Nova Vault", "Your team") })).toContain("missing_company");
    expect(ids({ ...good, body: good.body.replace("2026-12-22", "recently") })).toContain("missing_signal");
    expect(ids({ ...good, citedProofUrl: "https://www.knoxlabs.io/other" })).toContain("proof_url_mismatch");
    expect(ids({ ...good, body: good.body.replace(brief.proof.claim.replace(/\.$/, ""), "We cut risk by 80%") })).toEqual(expect.arrayContaining(["unverified_proof", "ungrounded_claim"]));
    expect(ids({ ...good, body: good.body.replace(/\n\n[^\n]+$/, "\n\nTrusted by teams like Acme, want to chat?") })).toContain("ungrounded_claim");
    expect(ids({ ...good, subject: "AgentShield" })).toContain("coming_soon_product");
  });

  it("keeps long signals within the word limit", async () => {
    const { brain, brief } = briefFor(seed());
    brief.signal.description = `Nova Vault ${"deployed another vault module ".repeat(30)}. Second sentence.`;
    const draft = await new DeterministicDraftProvider().generate({ brief });
    expect(validateDraft(draft, brief, brain).failures).toEqual([]);
  });

  it("configures providers from env", () => {
    expect(loadDraftConfig({})).toMatchObject({ provider: "dry-run", maxDraftsPerRun: 10 });
    expect(loadDraftConfig({ MAX_DRAFTS_PER_RUN: "999" }).maxDraftsPerRun).toBe(50);
    expect(() => getDraftProvider({ DRAFT_PROVIDER: "anthropic" })).toThrow("ANTHROPIC_API_KEY");
    expect(getDraftProvider({ DRAFT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test", DRAFT_MODEL: "m" })).toBeInstanceOf(AnthropicDraftProvider);
    expect(getDraftProvider({ DRAFT_PROVIDER: "openai", OPENAI_API_KEY: "test" })).toBeInstanceOf(OpenAIDraftProvider);
    const { brief } = briefFor(seed());
    const previous = parseDraftOutput('```json\n{"subject":"s","body":"b"}\n```', brief);
    expect(previous.citedSignalUrl).toBe(brief.signal.sourceUrl);
    expect(buildPrompt({ brief, repair: { previous, failures: [{ id: "banned_phrase", label: "x", passed: false, detail: "found" }] } }).user).toContain("banned_phrase: found");
  });
});
