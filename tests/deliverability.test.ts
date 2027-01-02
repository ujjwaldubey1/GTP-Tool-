import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openStore, type Draft, type Repository, type Store } from "../src/lib/db";
import { generateDraftForAccount } from "../src/lib/drafting/engine";
import { DeterministicDraftProvider } from "../src/lib/drafting/providers";
import { checkDomainHealth } from "../src/lib/deliverability/dns-health";
import { computeEffectiveDailyCap, createSenderInbox, resumeSenderInbox, selectNextSenderInbox } from "../src/lib/deliverability/inboxes";
import { shouldTriggerBounceBreaker } from "../src/lib/deliverability/breaker";
import { approveAndScheduleSequence, updateSendSettings } from "../src/lib/outbound/sequences";
import { processSendQueue } from "../src/lib/outbound/queue";
import { logReply } from "../src/lib/outbound/replies";
import { copyTestBrain, ctx } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
const approver = "Ujjwal Dubey";
const monday = new Date("2027-01-04T10:00:00.000Z");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-deliv-"));
  copyTestBrain(dir);
  store = openStore(path.join(dir, "test.db"));
  repo = store.repo;
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function mockDns(map: Record<string, string[]>) {
  return async (name: string) => map[name] ?? [];
}

async function draftFor(domain: string, name: string, person = "Alice Fixture"): Promise<Draft> {
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const account = repo.createAccount({ name, website: domain, segment: "web3", sourceUrl, sourceDate: "2026-12-22" }, ctx).record!;
  repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch`, sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" }, ctx);
  repo.createPerson({ accountId: account.id, name: person, title: "CTO", email: `alice@${domain}`, emailVerificationStatus: "valid", sourceUrl: `https://${domain}/team` }, ctx);
  repo.recordQualification({ accountId: account.id, status: "shortlisted", score: 90, reasons: ["test"] }, ctx);
  const report = await generateDraftForAccount(account.id, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now: new Date("2026-12-29T12:00:00.000Z"), maxDrafts: 10 });
  expect(report.outcomes[0].status).toBe("pending_review");
  return report.outcomes[0].draft!;
}

function enableQueue() {
  updateSendSettings(
    { autoSendEnabled: true, timezone: "UTC", sendWindowStartHour: 9, sendWindowEndHour: 17, weekdaysOnly: true, minGapSeconds: 0, maxSendsPerDay: 20 },
    { repo, actor: "test" },
  );
}

describe("example 1: SPF DKIM DMARC", () => {
  it("scores a healthy sender domain at 100", async () => {
    const result = await checkDomainHealth("good-sender.example", {
      dnsResolver: mockDns({
        "good-sender.example": ["v=spf1 include:_spf.resend.com ~all"],
        "_dmarc.good-sender.example": ["v=DMARC1; p=reject;"],
        "resend._domainkey.good-sender.example": ["v=DKIM1; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC"],
      }),
    });
    expect(result.spfStatus).toBe("pass");
    expect(result.dmarcStatus).toBe("pass");
    expect(result.dmarcPolicy).toBe("reject");
    expect(result.dkimStatus).toBe("pass");
    expect(result.dkimSelectorMatched).toBe("resend");
    expect(result.overallStatus).toBe("healthy");
    expect(result.score).toBe(100);
  });

  it("marks a broken sender domain critical with fix hints", async () => {
    const result = await checkDomainHealth("broken-sender.example", {
      dnsResolver: mockDns({
        "broken-sender.example": ["v=spf1 +all"],
      }),
    });
    expect(result.overallStatus).toBe("critical");
    expect(result.recommendations.length).toBeGreaterThan(0);
    expect(result.recommendations.join(" ")).toMatch(/SPF|DMARC|\+all/i);
  });
});

describe("example 2: warmup ramp", () => {
  it("computes Day 0/2/4 caps and ceilings at 20", () => {
    const inbox = {
      status: "warming" as const,
      warmupStartedAt: "2027-01-01T00:00:00.000Z",
      baseDailyCap: 5,
      rampStepPerDay: 3,
      maxDailyCap: 20,
    };
    expect(computeEffectiveDailyCap(inbox, new Date("2027-01-01T12:00:00.000Z"))).toBe(5);
    expect(computeEffectiveDailyCap(inbox, new Date("2027-01-03T12:00:00.000Z"))).toBe(11);
    expect(computeEffectiveDailyCap(inbox, new Date("2027-01-05T12:00:00.000Z"))).toBe(17);
    expect(computeEffectiveDailyCap(inbox, new Date("2027-01-07T12:00:00.000Z"))).toBe(20);
  });
});

describe("example 3: LRU rotation and sticky follow-ups", () => {
  it("rotates Touch 1 across inboxes and keeps Touch 2 on the original sender", async () => {
    enableQueue();
    const a = createSenderInbox({ email: "a@sender.example", displayName: "A", providerKind: "dry_run", status: "active" }, { repo, actor: "test" });
    const b = createSenderInbox({ email: "b@sender.example", displayName: "B", providerKind: "dry_run", status: "active" }, { repo, actor: "test" });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const first = await draftFor("alpha-mail.example", "Alpha Mail", "Ann Alpha");
    const second = await draftFor("beta-mail.example", "Beta Mail", "Ben Beta");
    expect(approveAndScheduleSequence(first.id, { approverName: approver, followUps: [{ delayDays: 3, subject: `Re: ${first.subject}`, body: "The note on Alpha Mail is still relevant if a short look would help. Worth a reply?" }] }, { repo, actor: approver, brainDir: dir, now: monday }).ok).toBe(true);
    expect(approveAndScheduleSequence(second.id, { approverName: approver, followUps: [] }, { repo, actor: approver, brainDir: dir, now: monday }).ok).toBe(true);

    const run = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true });
    expect(run.sent).toBe(2);
    const sends = repo.listSends().filter((row) => row.status === "dry_run_logged");
    const firstSend = sends.find((row) => row.draftId === first.id);
    const secondSend = sends.find((row) => row.draftId === second.id);
    expect(firstSend?.senderInboxId).toBe(a.inbox.id);
    expect(secondSend?.senderInboxId).toBe(b.inbox.id);

    const later = new Date("2027-01-07T10:00:00.000Z");
    const follow = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: later, dryRun: true });
    expect(follow.sent).toBe(1);
    const touch2 = repo.listSends().find((row) => row.draftId === first.id && row.sequenceStepId && row.id !== firstSend?.id);
    expect(touch2?.senderInboxId).toBe(a.inbox.id);
    const sticky = selectNextSenderInbox(undefined, { repo, stickyInboxId: a.inbox.id, now: later, minGapSeconds: 0 });
    expect(sticky.ok && !sticky.fallback && sticky.inbox.id).toBe(a.inbox.id);
  });
});

describe("example 4: bounce circuit breaker", () => {
  it("pauses the inbox at >=2% hard bounces and blocks later sends", async () => {
    enableQueue();
    const created = createSenderInbox({ email: "a@sender.example", displayName: "A", providerKind: "dry_run", status: "active" }, { repo, actor: "test" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const draft = await draftFor("gamma-mail.example", "Gamma Mail");
    expect(approveAndScheduleSequence(draft.id, { approverName: approver, followUps: [{ delayDays: 3, subject: `Re: ${draft.subject}`, body: "The note on Gamma Mail is still relevant if a short look would help. Worth a reply?" }] }, { repo, actor: approver, brainDir: dir, now: monday }).ok).toBe(true);
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true })).sent).toBe(1);
    repo.setInboxCounters(created.inbox.id, 10, 0);
    const send = repo.getSendForDraft(draft.id)!;
    expect(logReply(send.id, { outcome: "hard_bounce" }, { repo, actor: "test" }).ok).toBe(true);
    expect(repo.getSenderInbox(created.inbox.id)?.status).toBe("paused_bounce");
    expect(repo.listAllEvents().some((event) => event.action === "bounce_circuit_breaker_triggered")).toBe(true);
    expect(shouldTriggerBounceBreaker(10, 1)).toBe(true);

    const next = await draftFor("delta-mail.example", "Delta Mail");
    expect(approveAndScheduleSequence(next.id, { approverName: approver, followUps: [] }, { repo, actor: approver, brainDir: dir, now: monday }).ok).toBe(true);
    const blocked = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: new Date("2027-01-04T10:05:00.000Z"), dryRun: true });
    expect(blocked.sent).toBe(0);
    expect(repo.listSends().some((row) => row.draftId === next.id)).toBe(false);
  });
});

describe("example 5: human resume", () => {
  it("requires a named operator and lets queued sends resume", async () => {
    enableQueue();
    const created = createSenderInbox({ email: "a@sender.example", displayName: "A", providerKind: "dry_run", status: "active" }, { repo, actor: "test" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const draft = await draftFor("epsilon-mail.example", "Epsilon Mail");
    expect(approveAndScheduleSequence(draft.id, { approverName: approver, followUps: [] }, { repo, actor: approver, brainDir: dir, now: monday }).ok).toBe(true);
    expect((await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: monday, dryRun: true })).sent).toBe(1);
    repo.setInboxCounters(created.inbox.id, 10, 0);
    expect(logReply(repo.getSendForDraft(draft.id)!.id, { outcome: "hard_bounce" }, { repo, actor: "test" }).ok).toBe(true);

    const resumed = resumeSenderInbox(created.inbox.id, { operatorName: "Ujjwal Dubey", reason: "Cleaned list & verified DMARC" }, { repo, actor: approver });
    expect(resumed.ok).toBe(true);
    expect(repo.getSenderInbox(created.inbox.id)?.status).not.toBe("paused_bounce");
    expect(repo.listAllEvents().some((event) => event.action === "inbox_resumed_by_human")).toBe(true);

    const next = await draftFor("zeta-mail.example", "Zeta Mail");
    expect(approveAndScheduleSequence(next.id, { approverName: approver, followUps: [] }, { repo, actor: approver, brainDir: dir, now: monday }).ok).toBe(true);
    const sent = await processSendQueue(undefined, { repo, actor: "test", brainDir: dir, now: new Date("2027-01-04T10:05:00.000Z"), dryRun: true });
    expect(sent.sent).toBe(1);
    expect(repo.getSendForDraft(next.id)?.senderInboxId).toBe(created.inbox.id);
  });
});
