import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadBrain } from "../src/lib/brain/loader";
import type { Repository, Store } from "../src/lib/db";
import { buildResearchBrief } from "../src/lib/drafting/brief";
import { generateDraftForAccount, previewDraftStyles } from "../src/lib/drafting/engine";
import { DeterministicDraftProvider } from "../src/lib/drafting/providers";
import { countWords } from "../src/lib/drafting/text";
import { validateDraft } from "../src/lib/drafting/validator";
import { getWorkspaceVoiceSettings, recentExamples, saveVoiceExample, syncVoiceExamplesToBrain, updateWorkspaceVoiceSettings } from "../src/lib/drafting/voice-learning";
import { copyTestBrain, ctx, memoryStore } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
const now = new Date("2026-12-29T12:00:00.000Z");

beforeEach(() => {
  store = memoryStore();
  repo = store.repo;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-voice-"));
  copyTestBrain(dir);
});

afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function seed(domain = "nova-vault.example") {
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const account = repo.createAccount({ name: "Nova Vault", website: domain, segment: "web3", sourceUrl, sourceDate: "2026-12-22" }, ctx).record!;
  const signal = repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: "Nova Vault announced its mainnet launch", sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" }, ctx).record!;
  const person = repo.createPerson(
    { accountId: account.id, name: "Alice Fixture", title: "CTO", email: `alice@${domain}`, emailVerificationStatus: "valid", sourceUrl: `https://${domain}/team` },
    ctx,
  ).record!;
  const qualified = repo.recordQualification({ accountId: account.id, status: "shortlisted", score: 90, reasons: ["test"] }, ctx).record!;
  return { account: qualified, person, signal };
}

describe("example 1: short_punchy deterministic draft", () => {
  it("writes a short lowercase draft with no exclamation marks", async () => {
    updateWorkspaceVoiceSettings("default", { activePreset: "short_punchy", maxWords: 40, noExclamationMarks: true, lowercaseSubject: true }, { repo, actor: "test" });
    const s = seed();
    const report = await generateDraftForAccount(s.account.id, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now, maxDrafts: 10 });
    const draft = report.outcomes[0].draft!;
    expect(report.outcomes[0].status).toBe("pending_review");
    expect(draft.stylePreset).toBe("short_punchy");
    expect(draft.wordCount).toBeLessThanOrEqual(40);
    expect(countWords(draft.body!)).toBeLessThanOrEqual(40);
    expect(draft.subject).toBe(draft.subject!.toLowerCase());
    expect(`${draft.subject}${draft.body}`).not.toContain("!");
    const brain = loadBrain({ dir });
    expect(validateDraft({ subject: draft.subject!, body: draft.body!, citedSignalUrl: draft.citedSignalUrl!, citedProofUrl: draft.citedProofUrl! }, draft.researchBrief!, brain).ok).toBe(true);
  });
});

describe("example 2: validator style rules", () => {
  it("fails exclamation marks and mixed-case subjects", async () => {
    updateWorkspaceVoiceSettings("default", { noExclamationMarks: true, lowercaseSubject: true }, { repo, actor: "test" });
    const s = seed();
    const brain = loadBrain({ dir });
    const settings = getWorkspaceVoiceSettings("default", { repo });
    const examples = recentExamples("default", { repo });
    const built = buildResearchBrief(s.account, s.person, s.signal, brain, {
      now,
      voice: {
        settings,
        winning: examples.winning.map((e) => ({ subject: e.subject, body: e.body, reason: e.reason })),
        rejected: examples.rejected.map((e) => ({ subject: e.subject, body: e.body, reason: e.reason })),
      },
    });
    if (!built.ok) throw new Error(built.reason);
    const good = await new DeterministicDraftProvider().generate({ brief: built.brief });
    const result = validateDraft({ ...good, subject: "Quick Question!", body: `${good.body}!` }, built.brief, brain);
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.id)).toEqual(expect.arrayContaining(["exclamation_mark_disallowed", "subject_not_lowercase"]));
  });
});

describe("example 3: hard word ceiling", () => {
  it("rejects max_words 150", () => {
    expect(() => updateWorkspaceVoiceSettings("default", { maxWords: 150 }, { repo, actor: "test" })).toThrow(/75|maxWords|<=|less than or equal/i);
    expect(getWorkspaceVoiceSettings("default", { repo }).maxWords).toBe(54);
  });
});

describe("example 4: few-shot cap and voice.md sync", () => {
  it("keeps the 3 newest winning and 2 newest rejected examples and syncs voice.md", () => {
    const s = seed();
    for (let i = 1; i <= 4; i++) {
      saveVoiceExample("default", { kind: "winning", subject: `win ${i}`, body: `Winning body ${i} for Nova Vault.`, reason: `won ${i}` }, { repo, actor: "test" });
    }
    for (let i = 1; i <= 3; i++) {
      saveVoiceExample("default", { kind: "rejected", subject: `lose ${i}`, body: `Rejected body ${i}.`, reason: `lost ${i}` }, { repo, actor: "test" });
    }
    const brain = loadBrain({ dir });
    const settings = getWorkspaceVoiceSettings("default", { repo });
    const examples = recentExamples("default", { repo });
    const built = buildResearchBrief(s.account, s.person, s.signal, brain, {
      now,
      voice: {
        settings,
        winning: examples.winning.map((e) => ({ subject: e.subject, body: e.body, reason: e.reason })),
        rejected: examples.rejected.map((e) => ({ subject: e.subject, body: e.body, reason: e.reason })),
      },
    });
    if (!built.ok) throw new Error(built.reason);
    expect(built.brief.voice.winningExamples?.map((e) => e.subject)).toEqual(["win 4", "win 3", "win 2"]);
    expect(built.brief.voice.rejectedExamples?.map((e) => e.subject)).toEqual(["lose 3", "lose 2"]);
    const synced = syncVoiceExamplesToBrain("default", { repo, actor: "test", dir });
    expect(synced.winning).toBe(4);
    expect(synced.rejected).toBe(3);
    const reloaded = loadBrain({ dir });
    expect(reloaded.voice.examples.winning).toHaveLength(4);
    expect(reloaded.voice.examples.rejected).toHaveLength(3);
    expect(reloaded.voice.examples.winning.some((line) => line.includes("win 4"))).toBe(true);
    expect(reloaded.voice.examples.rejected.some((line) => line.includes("lose 3"))).toBe(true);
  });
});

describe("example 5: side-by-side preview", () => {
  it("returns two validated previews without inserting drafts", async () => {
    const s = seed();
    const before = repo.listDrafts().length;
    const result = await previewDraftStyles(s.account.id, s.person.id, ["direct_founder", "technical_peer"], {
      repo,
      brainDir: dir,
      provider: new DeterministicDraftProvider(),
      now,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.previews).toHaveLength(2);
    expect(result.previews[0].candidate.body).not.toBe(result.previews[1].candidate.body);
    expect(result.previews.every((p) => p.validation.ok)).toBe(true);
    expect(repo.listDrafts()).toHaveLength(before);
  });
});
