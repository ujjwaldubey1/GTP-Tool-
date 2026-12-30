import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brainDir } from "../src/lib/brain/loader";
import { BRAIN_FILES } from "../src/lib/brain/schemas";
import { parseCsv } from "../src/lib/csv";
import { openStore, type Draft, type Repository, type Store } from "../src/lib/db";
import { UNSUBSCRIBE_LINE } from "../src/lib/domain/constants";
import { generateDraftForAccount } from "../src/lib/drafting/engine";
import { DeterministicDraftProvider } from "../src/lib/drafting/providers";
import { getBounceHealth } from "../src/lib/enrichment/bounce-health";
import { approveDraft, rejectDraft } from "../src/lib/outbound/approval";
import { exportCrmCsv } from "../src/lib/outbound/crm-export";
import { DryRunSendProvider, getSendProvider, ResendSendProvider } from "../src/lib/outbound/providers";
import { logReply } from "../src/lib/outbound/replies";
import { sendApprovedDraft } from "../src/lib/outbound/sender";
import { CRM_COLUMNS, type SendProvider } from "../src/lib/outbound/types";
import { ctx } from "./helpers";

let store: Store;
let repo: Repository;
let dir: string;
let dbPath: string;
const now = new Date("2026-12-29T12:00:00.000Z");
const approver = "Ujjwal Dubey";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-outbound-"));
  for (const f of BRAIN_FILES) fs.copyFileSync(path.join(brainDir(), f), path.join(dir, f));
  dbPath = path.join(dir, "test.db");
  store = openStore(dbPath);
  repo = store.repo;
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function draftFor(domain = "nova-vault.example", name = "Nova Vault"): Promise<Draft> {
  const sourceUrl = `https://blog.${domain}/mainnet`;
  const account = repo.createAccount({ name, website: domain, segment: "web3", sourceUrl, sourceDate: "2026-12-22" }, ctx).record!;
  repo.createSignal({ accountId: account.id, signalType: "launch_or_funding", description: `${name} announced its mainnet launch`, sourceUrl, signalDate: "2026-12-22", evidenceKind: "first_hand" }, ctx);
  repo.createPerson({ accountId: account.id, name: "Alice Fixture", title: "CTO", email: `alice@${domain}`, emailVerificationStatus: "valid", sourceUrl: `https://${domain}/team` }, ctx);
  repo.recordQualification({ accountId: account.id, status: "shortlisted", score: 90, reasons: ["test"] }, ctx);
  const report = await generateDraftForAccount(account.id, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now, maxDrafts: 10 });
  expect(report.outcomes[0].status).toBe("pending_review");
  return report.outcomes[0].draft!;
}

const opts = () => ({ repo, brainDir: dir });
const send = (id: number, env: Record<string, string> = { ENABLE_LIVE_SEND: "false" }, provider?: SendProvider) =>
  sendApprovedDraft(id, { repo, actor: "test", brainDir: dir, env, provider });
const events = (action: string) => repo.listAllEvents().filter((e) => e.action === action);

function raw<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  db.pragma("foreign_keys = ON");
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

async function sent(domain: string, name: string) {
  const draft = await draftFor(domain, name);
  expect(approveDraft(draft.id, { approverName: approver }, opts()).ok).toBe(true);
  const result = await send(draft.id);
  if (!result.ok) throw new Error(result.code);
  return { draft, send: result.send };
}

describe("example 1: approval required", () => {
  it("blocks sending an unapproved draft", async () => {
    const draft = await draftFor();
    const spy = vi.spyOn(DryRunSendProvider.prototype, "send");
    expect(await send(draft.id)).toMatchObject({ ok: false, code: "approval_required" });
    expect(spy).not.toHaveBeenCalled();
    expect(repo.listSends()).toHaveLength(0);
    expect(events("send.blocked")[0].details.code).toBe("approval_required");
  });

  it("requires a named approver in code and in SQLite", async () => {
    const draft = await draftFor();
    for (const approverName of ["", "   ", "operator"]) {
      expect(approveDraft(draft.id, { approverName }, opts())).toMatchObject({ ok: false, code: "approver_required" });
    }
    raw((db) => {
      expect(() => db.prepare("INSERT INTO approvals (draft_id, decision, approver_name, decided_at) VALUES (?, 'approved', ' ', '2026-12-29T00:00:00.000Z')").run(draft.id)).toThrow();
      expect(() => db.prepare("UPDATE drafts SET status = 'approved' WHERE id = ?").run(draft.id)).toThrow(/matching approval/);
      expect(() =>
        db.prepare("INSERT INTO sends (draft_id, run_id, provider_name, mode, recipient_email, subject, final_body, status, sent_at) VALUES (?, ?, 'x', 'dry_run', 'alice@nova-vault.example', ?, ?, 'dry_run_logged', '2026-12-29T00:00:00.000Z')").run(draft.id, draft.runId, draft.subject, `${draft.body}\n\n${UNSUBSCRIBE_LINE}`),
      ).toThrow(/approval_required/);
    });
  });
});

describe("example 2: dry-run send and idempotency", () => {
  it("sends once in dry-run mode with the unsubscribe line", async () => {
    const draft = await draftFor();
    expect(approveDraft(draft.id, { approverName: approver }, opts()).ok).toBe(true);
    const live = { name: "live", mode: "live" as const, send: vi.fn(async () => ({ messageId: "x" })) };
    const first = await send(draft.id, { ENABLE_LIVE_SEND: "false" }, live);
    expect(first.ok).toBe(true);
    expect(live.send).not.toHaveBeenCalled();
    const [row] = repo.listSends();
    expect(row).toMatchObject({ mode: "dry_run", status: "dry_run_logged", providerName: "dry-run", recipientEmail: "alice@nova-vault.example" });
    expect(row.finalBody).toBe(`${draft.body}\n\n${UNSUBSCRIBE_LINE}`);
    expect(repo.getDraft(draft.id)!.status).toBe("sent");

    expect(await send(draft.id)).toMatchObject({ ok: false, code: "already_sent" });
    expect(repo.listSends()).toHaveLength(1);
    raw((db) => {
      expect(() => db.prepare("UPDATE approvals SET approver_name = 'Someone Else'").run()).toThrow(/append-only/);
      expect(() => db.prepare("DELETE FROM approvals").run()).toThrow(/append-only/);
    });
  });

  it("does not double-send concurrent calls", async () => {
    const draft = await draftFor();
    approveDraft(draft.id, { approverName: approver }, opts());
    const results = await Promise.all([send(draft.id), send(draft.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(repo.listSends()).toHaveLength(1);
  });

  it("sends the edited text", async () => {
    const draft = await draftFor();
    expect(approveDraft(draft.id, { approverName: approver, editedSubject: "Nova Vault mainnet" }, opts()).ok).toBe(true);
    const result = await send(draft.id);
    expect(result.ok && result.send.subject).toBe("Nova Vault mainnet");
  });
});

describe("example 3: edit validation", () => {
  it("blocks an invalid edit and keeps the draft pending", async () => {
    const draft = await draftFor();
    const result = approveDraft(draft.id, { approverName: approver, editedBody: "Hope you're well — try Site Guard today!" }, opts());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("validation_failed");
    expect(result.failures.map((f) => f.id)).toEqual(expect.arrayContaining(["banned_phrase", "coming_soon_product"]));
    expect(repo.getDraft(draft.id)!.status).toBe("pending_review");
    expect(repo.listApprovals()).toHaveLength(0);
  });

  it("rejects with a reason and refuses later decisions", async () => {
    const draft = await draftFor();
    expect(rejectDraft(draft.id, { approverName: approver, reason: " " }, opts())).toMatchObject({ ok: false, code: "reason_required" });
    expect(rejectDraft(draft.id, { approverName: approver, reason: "wrong timing" }, opts()).ok).toBe(true);
    expect(repo.getDraft(draft.id)!.status).toBe("rejected");
    expect(approveDraft(draft.id, { approverName: approver }, opts())).toMatchObject({ ok: false, code: "not_pending_review" });
    expect(await send(draft.id)).toMatchObject({ ok: false, code: "approval_required" });
  });
});

describe("example 4: suppression and daily cap", () => {
  it("blocks a domain suppressed after approval", async () => {
    const draft = await draftFor();
    approveDraft(draft.id, { approverName: approver }, opts());
    repo.addSuppression({ type: "domain", value: "nova-vault.example", reason: "customer", addedBy: "test" }, ctx);
    const spy = vi.spyOn(DryRunSendProvider.prototype, "send");
    expect(await send(draft.id)).toMatchObject({ ok: false, code: "suppressed" });
    expect(spy).not.toHaveBeenCalled();
    expect(events("send.blocked")[0]).toMatchObject({ outcome: "suppressed", details: { code: "suppressed" } });
  });

  it("enforces MAX_SENDS_PER_DAY", async () => {
    await sent("one.example", "One Vault");
    const draft = await draftFor("two.example", "Two Vault");
    approveDraft(draft.id, { approverName: approver }, opts());
    const spy = vi.spyOn(DryRunSendProvider.prototype, "send");
    expect(await send(draft.id, { MAX_SENDS_PER_DAY: "1" })).toMatchObject({ ok: false, code: "cap_reached" });
    expect(spy).not.toHaveBeenCalled();
    expect(events("cap_reached")).toHaveLength(1);
    expect(repo.listSends()).toHaveLength(1);
  });
});

describe("example 5: reply feedback", () => {
  it("suppresses opt-outs and invalidates hard bounces", async () => {
    const a = await sent("one.example", "One Vault");
    const b = await sent("two.example", "Two Vault");
    expect(getBounceHealth(repo)).toMatchObject({ sent: 2, bounced: 0, basis: "logged" });

    expect(logReply(a.send.id, { outcome: "opt_out" }, { repo, actor: "test" })).toMatchObject({ ok: true, suppressed: "alice@one.example" });
    expect(repo.listSuppression().find((s) => s.value === "alice@one.example")).toMatchObject({ type: "email", reason: "opt_out", addedBy: "reply_loop" });
    const again = await generateDraftForAccount(a.draft.accountId, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now, maxDrafts: 10 });
    expect(again.outcomes[0].reason).toMatch(/^suppressed/);

    expect(logReply(b.send.id, { outcome: "hard_bounce" }, { repo, actor: "test" })).toMatchObject({ ok: true, invalidated: "alice@two.example" });
    expect(repo.getPerson(b.draft.personId!)!.emailVerificationStatus).toBe("invalid");
    expect(getBounceHealth(repo)).toMatchObject({ sent: 2, bounced: 1, rate: 0.5, warning: true });
    expect(logReply(b.send.id, { outcome: "hard_bounce" }, { repo, actor: "test" })).toMatchObject({ ok: false, code: "duplicate_reply" });
  });

  it("blocks a later approved send after an opt-out", async () => {
    const a = await sent("one.example", "One Vault");
    repo.createSignal({ accountId: a.draft.accountId, signalType: "contract_deployment", description: "One Vault deployed a new vault contract", sourceUrl: "https://one.example/deploy", signalDate: "2026-12-28", evidenceKind: "first_hand" }, ctx);
    const next = (await generateDraftForAccount(a.draft.accountId, { repo, actor: "test", brainDir: dir, provider: new DeterministicDraftProvider(), now, maxDrafts: 10 })).outcomes[0].draft!;
    expect(approveDraft(next.id, { approverName: approver }, opts()).ok).toBe(true);
    logReply(a.send.id, { outcome: "opt_out" }, { repo, actor: "test" });
    expect(await send(next.id)).toMatchObject({ ok: false, code: "suppressed" });
  });
});

describe("providers and CRM export", () => {
  it("keeps live sending off unless enabled and configured", async () => {
    expect(getSendProvider({})).toBeInstanceOf(DryRunSendProvider);
    expect(getSendProvider({ ENABLE_LIVE_SEND: "TRUE", RESEND_API_KEY: "k", OUTBOUND_FROM_EMAIL: "me@knox.example" })).toBeInstanceOf(DryRunSendProvider);
    expect(() => new ResendSendProvider({ RESEND_API_KEY: "k" })).toThrow("ENABLE_LIVE_SEND");
    expect(() => getSendProvider({ ENABLE_LIVE_SEND: "true" })).toThrow("RESEND_API_KEY");

    const draft = await draftFor();
    approveDraft(draft.id, { approverName: approver }, opts());
    expect(await send(draft.id, { ENABLE_LIVE_SEND: "true" })).toMatchObject({ ok: false, code: "provider_unavailable" });
    expect(repo.listSends()).toHaveLength(0);
  });

  it("records live results through a mocked transport", async () => {
    const env = { ENABLE_LIVE_SEND: "true", RESEND_API_KEY: "test-key", OUTBOUND_FROM_EMAIL: "me@knox.example" };
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
    const draft = await draftFor();
    approveDraft(draft.id, { approverName: approver }, opts());
    const result = await send(draft.id, env, new ResendSendProvider(env, fetcher));
    expect(result).toMatchObject({ ok: true, send: { mode: "live", status: "sent", providerMessageId: "msg_1" } });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const other = await draftFor("two.example", "Two Vault");
    approveDraft(other.id, { approverName: approver }, opts());
    const failing = new ResendSendProvider(env, async () => new Response("{}", { status: 500 }));
    expect(await send(other.id, env, failing)).toMatchObject({ ok: false, code: "send_failed" });
    expect(await send(other.id, env, failing)).toMatchObject({ ok: false, code: "already_sent" });
  });

  it("exports approved and sent records as RFC 4180 CSV", async () => {
    const a = await sent("one.example", "One Vault");
    logReply(a.send.id, { outcome: "interested", notes: 'Said "yes", call\nTuesday' }, { repo, actor: "test" });
    const b = await draftFor("two.example", "Two Vault");
    approveDraft(b.id, { approverName: approver }, opts());
    await draftFor("three.example", "Three Vault");

    const { csv, summary } = exportCrmCsv({ repo, actor: "test" });
    expect(summary).toEqual({ total: 2, approved: 1, sent: 1, replied: 1 });
    const rows = parseCsv(csv);
    expect(rows[0].cells).toEqual([...CRM_COLUMNS]);
    const first = Object.fromEntries(CRM_COLUMNS.map((c, i) => [c, rows[1].cells[i]]));
    expect(first).toMatchObject({ domain: "one.example", contact_email: "alice@one.example", approver_name: approver, send_status: "dry_run_logged", reply_outcome: "interested", reply_notes: 'Said "yes", call\nTuesday' });
  });
});
