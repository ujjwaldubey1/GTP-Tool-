import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as cronGet, POST as cronPost } from "../src/app/api/cron/send-queue/route";
import { openStore, type Draft, type Repository, type Store } from "../src/lib/db";
import { generateDraftForAccount } from "../src/lib/drafting/engine";
import { DeterministicDraftProvider } from "../src/lib/drafting/providers";
import { approveAndScheduleSequence, updateSendSettings } from "../src/lib/outbound/sequences";
import { processSendQueue } from "../src/lib/outbound/queue";
import { SmtpSendProvider } from "../src/lib/outbound/providers";
import { logReply } from "../src/lib/outbound/replies";
import { isWithinSendWindow, nextSendWindowStart } from "../src/lib/outbound/window";
import { copyTestBrain, ctx } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
let dbPath: string;
const approver = "Ujjwal Dubey";
const sunday = new Date("2027-01-03T10:00:00.000Z");
const monday = new Date("2027-01-04T10:00:00.000Z");
const g = globalThis as typeof globalThis & { __gtmStore?: Store };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-seq-"));
  copyTestBrain(dir);
  dbPath = path.join(dir, "test.db");
  store = openStore(dbPath);
  repo = store.repo;
  g.__gtmStore = store;
});
afterEach(() => {
  store.close();
  g.__gtmStore = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function draftFor(domain = "nova-vault.example", name = "Nova Vault"): Promise<Draft> {
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const account = repo.createAccount({ name, website: domain, segment: "web3", sourceUrl, sourceDate: "2026-12-22" }, ctx).record!;
  repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch`, sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" }, ctx);
  repo.createPerson({ accountId: account.id, name: "Alice Fixture", title: "CTO", email: `alice@${domain}`, emailVerificationStatus: "valid", sourceUrl: `https://${domain}/team` }, ctx);
  repo.recordQualification({ accountId: account.id, status: "shortlisted", score: 90, reasons: ["test"] }, ctx);
  const report = await generateDraftForAccount(account.id, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now: new Date("2026-12-29T12:00:00.000Z"), maxDrafts: 10 });
  expect(report.outcomes[0].status).toBe("pending_review");
  return report.outcomes[0].draft!;
}

function enableAutoSend() {
  updateSendSettings(
    {
      autoSendEnabled: true,
      timezone: "UTC",
      sendWindowStartHour: 9,
      sendWindowEndHour: 17,
      weekdaysOnly: true,
      minGapSeconds: 180,
      maxSendsPerDay: 20,
    },
    { repo, actor: "test" },
  );
}

function enroll(draft: Draft, now: Date, followUps?: { delayDays: number; subject: string; body: string }[]) {
  return approveAndScheduleSequence(draft.id, { approverName: approver, followUps }, { repo, actor: approver, brainDir: dir, now });
}

describe("window helpers", () => {
  it("treats Sunday as outside a weekday window and snaps to Monday 09:00 UTC", () => {
    const settings = { timezone: "UTC", sendWindowStartHour: 9, sendWindowEndHour: 17, weekdaysOnly: true };
    expect(isWithinSendWindow(sunday, settings)).toBe(false);
    expect(isWithinSendWindow(monday, settings)).toBe(true);
    expect(nextSendWindowStart(sunday, settings).toISOString()).toBe("2027-01-04T09:00:00.000Z");
  });
});

describe("example 1: business-hour window", () => {
  it("defers Sunday sends and dispatches Touch 1 on Monday", async () => {
    enableAutoSend();
    const draft = await draftFor();
    const enrolled = enroll(draft, sunday);
    expect(enrolled.ok).toBe(true);
    if (!enrolled.ok) return;

    const sundayRun = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: sunday, dryRun: true });
    expect(sundayRun.sent).toBe(0);
    expect(repo.listSequenceSteps(enrolled.sequence.id)[0]).toMatchObject({ stepNumber: 1, status: "scheduled" });

    const mondayRun = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true });
    expect(mondayRun.sent).toBe(1);
    const steps = repo.listSequenceSteps(enrolled.sequence.id);
    expect(steps[0]).toMatchObject({ stepNumber: 1, status: "dry_run_logged" });
    expect(steps[1]).toMatchObject({ stepNumber: 2, status: "scheduled" });
    expect(steps[1].scheduledFor >= "2027-01-07T09:00:00.000Z").toBe(true);
    expect(repo.listAllEvents().some((event) => event.action === "email.sent")).toBe(true);
    expect(repo.listSends()).toHaveLength(1);
    expect(repo.listSends()[0].mode).toBe("dry_run");
  });
});

describe("example 2: pacing gap", () => {
  it("defers the second due email until min_gap_seconds has passed", async () => {
    enableAutoSend();
    const first = await draftFor("one.example", "One Vault");
    const second = await draftFor("two.example", "Two Vault");
    expect(enroll(first, monday, []).ok).toBe(true);
    expect(enroll(second, monday, []).ok).toBe(true);

    const t0 = new Date("2027-01-04T10:00:00.000Z");
    const t1 = new Date("2027-01-04T10:01:00.000Z");
    const t2 = new Date("2027-01-04T10:04:00.000Z");
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: t0, dryRun: true })).sent).toBe(1);
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: t1, dryRun: true })).sent).toBe(0);
    expect(repo.listSends()).toHaveLength(1);
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: t2, dryRun: true })).sent).toBe(1);
    expect(repo.listSends()).toHaveLength(2);
  });
});

describe("example 3: stop on reply, bounce, or suppression", () => {
  async function sentSequence() {
    enableAutoSend();
    const draft = await draftFor();
    const enrolled = enroll(draft, monday);
    expect(enrolled.ok).toBe(true);
    const run = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true });
    expect(run.sent).toBe(1);
    return { draft, sequenceId: enrolled.ok ? enrolled.sequence.id : 0, send: repo.listSends()[0] };
  }

  it("cancels remaining touches when a reply is logged", async () => {
    const { sequenceId, send } = await sentSequence();
    expect(logReply(send.id, { outcome: "interested" }, { repo, actor: "test" }).ok).toBe(true);
    const steps = repo.listSequenceSteps(sequenceId);
    expect(steps.filter((step) => step.stepNumber > 1).every((step) => step.status === "canceled_on_reply")).toBe(true);
    const later = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: new Date("2027-01-11T10:00:00.000Z"), dryRun: true });
    expect(later.sent).toBe(0);
    expect(repo.listSends()).toHaveLength(1);
  });

  it("cancels remaining touches on hard bounce", async () => {
    const { sequenceId, send } = await sentSequence();
    expect(logReply(send.id, { outcome: "hard_bounce" }, { repo, actor: "test" }).ok).toBe(true);
    expect(repo.listSequenceSteps(sequenceId).filter((step) => step.stepNumber > 1).every((step) => step.status === "canceled_on_bounce")).toBe(true);
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: new Date("2027-01-11T10:00:00.000Z"), dryRun: true })).sent).toBe(0);
  });

  it("cancels remaining touches when the domain is suppressed", async () => {
    const { sequenceId } = await sentSequence();
    repo.addSuppression({ type: "domain", value: "nova-vault.example", reason: "customer", addedBy: "test" }, ctx);
    expect(repo.listSequenceSteps(sequenceId).filter((step) => step.stepNumber > 1).every((step) => step.status === "canceled_on_suppression")).toBe(true);
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: new Date("2027-01-11T10:00:00.000Z"), dryRun: true })).sent).toBe(0);
  });
});

describe("example 4: unapproved or invalid follow-ups never enroll", () => {
  it("rejects banned follow-up text and empty approver names before writing sequences", async () => {
    const draft = await draftFor();
    const banned = enroll(draft, monday, [
      { delayDays: 3, subject: "Re: nova", body: "Hope you're well, try Site Guard today." },
      { delayDays: 7, subject: "Re: nova", body: "Closing this out. Reply if useful." },
    ]);
    expect(banned.ok).toBe(false);
    expect(repo.listSequences()).toHaveLength(0);
    expect(repo.listSequenceSteps()).toHaveLength(0);
    expect(repo.getDraft(draft.id)!.status).toBe("pending_review");

    const unnamed = approveAndScheduleSequence(draft.id, { approverName: "", followUps: [] }, { repo, actor: "test", brainDir: dir, now: monday });
    expect(unnamed).toMatchObject({ ok: false, code: "approver_required" });
    expect(repo.listSequences()).toHaveLength(0);
    expect(repo.listApprovals()).toHaveLength(0);
  });
});

describe("example 5: cron auth and idempotent dispatch", () => {
  it("returns 401 without a valid bearer secret and never double-sends a due step", async () => {
    const cron = (auth?: string) => new Request("http://localhost/api/cron/send-queue", { method: "POST", headers: auth ? { authorization: auth } : {} });
    expect((await cronPost(cron("Bearer anything"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "cron-test-value");
    expect((await cronPost(cron())).status).toBe(401);
    expect((await cronPost(cron("Bearer wrong"))).status).toBe(401);
    expect((await cronGet(cron())).status).toBe(401);

    enableAutoSend();
    const draft = await draftFor();
    expect(enroll(draft, monday, []).ok).toBe(true);
    const first = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true });
    const second = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true });
    expect(first.sent).toBe(1);
    expect(second.sent).toBe(0);
    expect(repo.listSends()).toHaveLength(1);

    const liveSmtp = { ENABLE_LIVE_SEND: "true", SMTP_HOST: "smtp.example", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASS: "p", OUTBOUND_FROM_EMAIL: "me@knox.example" };
    expect(() => new SmtpSendProvider({ ...liveSmtp, ENABLE_LIVE_SEND: "false" })).toThrow(/ENABLE_LIVE_SEND/);
  });
});
