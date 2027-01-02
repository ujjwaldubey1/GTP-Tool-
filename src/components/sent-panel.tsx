"use client";

import { useState } from "react";
import { DownloadIcon, ReplyIcon } from "lucide-react";
import { exportCrmAction, logReplyAction, saveSendVoiceExampleAction } from "@/app/actions";
import { pill, SendModeBadge, StatusLine, TONE, toMessage, type Message } from "@/components/approval-queue";
import { BounceHealthCard } from "@/components/contacts-panel";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { REPLY_OUTCOMES, type ReplyOutcome } from "@/lib/domain/constants";
import type { BounceHealth } from "@/lib/enrichment/bounce-health";
import { CrmSyncPanel } from "@/components/crm-sync-panel";
import type { CrmSyncView } from "@/lib/crm/view";
import type { OutboundView, SentRow } from "@/lib/outbound/view";
import { cn } from "@/lib/utils";

const OUTCOME_TONE: Record<ReplyOutcome, string> = {
  positive_meeting: TONE.green,
  interested: TONE.green,
  neutral: TONE.zinc,
  not_interested: TONE.amber,
  opt_out: TONE.red,
  hard_bounce: TONE.red,
};

const time = (iso: string) => `${iso.slice(0, 16).replace("T", " ")}Z`;

function SentCard({ row, onDone }: { row: SentRow; onDone: (m: Message) => void }) {
  const { send, draft, approval, replies } = row;
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<ReplyOutcome | "">("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!outcome || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await logReplyAction(send.id, { outcome, notes });
      if (r.ok) {
        setOpen(false);
        setOutcome("");
        setNotes("");
        onDone(toMessage(r));
      } else setError(r.error);
    } catch {
      setError("Request failed. Check that the local server is running.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="grid gap-3 rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{draft.contact} · {draft.company}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{send.recipientEmail}</p>
        </div>
        <span className={cn(pill, send.status === "failed" ? TONE.red : send.mode === "live" ? TONE.sky : TONE.amber)}>{send.status}</span>
      </header>

      <ol className="grid gap-1 border-l pl-3 text-[11px] text-muted-foreground" aria-label="Audit trail">
        <li>Drafted <span className="font-mono">{time(draft.createdAt)}</span> by {draft.providerName}</li>
        <li>Approved by <span className="text-foreground">{approval.approverName}</span> <span className="font-mono">{time(approval.decidedAt)}</span>{approval.editedSubject || approval.editedBody ? " (edited)" : ""}</li>
        <li>{send.status === "failed" ? `Send failed: ${send.errorMessage}` : send.mode === "live" ? `Sent via ${send.providerName}` : "Dry-run logged"} <span className="font-mono">{time(send.sentAt)}</span></li>
      </ol>

      <details className="rounded-md border bg-background/40 text-xs">
        <summary className="cursor-pointer px-3 py-2 font-medium">{send.subject}</summary>
        <p className="border-t p-3 break-words whitespace-pre-wrap">{send.finalBody}</p>
      </details>

      {replies.length > 0 && (
        <ul className="grid gap-1.5">
          {replies.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-2 text-xs">
              <span className={cn(pill, OUTCOME_TONE[r.outcome])}>{r.outcome}</span>
              <span className="font-mono text-[11px] text-muted-foreground">{time(r.receivedAt)}</span>
              {r.notes && <span className="break-words">{r.notes}</span>}
            </li>
          ))}
        </ul>
      )}

      {replies[0] && (replies[0].outcome === "positive_meeting" || replies[0].outcome === "interested" || replies[0].outcome === "not_interested") && (
        <div className="flex flex-wrap gap-2">
          {(replies[0].outcome === "positive_meeting" || replies[0].outcome === "interested") && (
            <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
              const r = await saveSendVoiceExampleAction(send.id, "winning", replies[0].notes ?? replies[0].outcome);
              if (r.ok) onDone({ ok: true, text: r.message });
              else setError(r.error);
            }}>Save as Winning Example</Button>
          )}
          {replies[0].outcome === "not_interested" && (
            <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
              const r = await saveSendVoiceExampleAction(send.id, "rejected", replies[0].notes ?? "not interested");
              if (r.ok) onDone({ ok: true, text: r.message });
              else setError(r.error);
            }}>Save as Rejected Example</Button>
          )}
        </div>
      )}

      {send.status !== "failed" && (open ? (
        <form onSubmit={submit} className="grid gap-2 rounded-md border p-3">
          <Label htmlFor={`outcome-${send.id}`} className="text-xs">Outcome</Label>
          <select id={`outcome-${send.id}`} autoFocus required value={outcome} onChange={(e) => setOutcome(e.target.value as ReplyOutcome)} className="h-8 rounded-md border bg-background px-2 text-xs">
            <option value="" disabled>Choose an outcome</option>
            {REPLY_OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          {outcome === "opt_out" && <p className="text-[11px] text-red-300">This adds {send.recipientEmail} to suppression.</p>}
          {outcome === "hard_bounce" && <p className="text-[11px] text-red-300">This marks {send.recipientEmail} invalid.</p>}
          <Label htmlFor={`notes-${send.id}`} className="text-xs">Notes</Label>
          <Textarea id={`notes-${send.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !outcome}>{busy ? "Saving…" : "Save reply"}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        </form>
      ) : (
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => setOpen(true)}>
          <ReplyIcon />
          Log Reply
        </Button>
      ))}
    </article>
  );
}

export function SentPanel({ view, bounce, crm }: { view: OutboundView; bounce: BounceHealth; crm: CrmSyncView }) {
  const [message, setMessage] = useState<Message>(null);
  const [exporting, setExporting] = useState(false);
  const replies = view.sent.flatMap((s) => s.replies);
  const count = (o: ReplyOutcome) => replies.filter((r) => r.outcome === o).length;

  async function download() {
    setExporting(true);
    setMessage(null);
    try {
      const r = await exportCrmAction();
      if (!r.ok) return setMessage({ ok: false, text: r.error });
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `knox-crm-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setMessage({ ok: true, text: `Exported ${r.total} CRM records.` });
    } catch {
      setMessage({ ok: false, text: "Export failed." });
    } finally {
      setExporting(false);
    }
  }

  const stats: [string, number][] = [
    ["Sends", view.sent.length],
    ["Meetings", count("positive_meeting")],
    ["Interested", count("interested")],
    ["Opt-outs", count("opt_out")],
  ];

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {stats.map(([label, n]) => (
          <div key={label} className="rounded-lg border bg-card px-4 py-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{n}</p>
          </div>
        ))}
        <BounceHealthCard health={bounce} />
      </div>
      <Panel
        title="Sent & Replies"
        action={
          <div className="flex items-center gap-2">
            <SendModeBadge live={view.liveSend} />
            <Button size="sm" variant="outline" disabled={exporting} onClick={download}>
              <DownloadIcon />
              Export CRM CSV
            </Button>
          </div>
        }
      >
        <p className="px-4 py-3 text-[11px] text-muted-foreground">
          {bounce.basis === "logged" ? `Hard bounces: ${bounce.bounced} of ${bounce.sent} sends. Warning at 2.0%.` : "Bounce health switches to logged bounces after the first send."}
        </p>
        <StatusLine message={message} />
      </Panel>
      <CrmSyncPanel view={crm} />
      {view.sent.length === 0 ? (
        <div className="rounded-lg border bg-card"><EmptyState title="Nothing sent yet" hint="Approve a draft and send it from the Approval Queue." /></div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {view.sent.map((row) => <SentCard key={row.send.id} row={row} onDone={setMessage} />)}
        </div>
      )}
    </div>
  );
}
