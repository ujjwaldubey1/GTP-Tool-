"use client";

import { useEffect, useState } from "react";
import { CheckIcon, ExternalLinkIcon, SendIcon, XIcon } from "lucide-react";
import { approveDraftAction, rejectDraftAction, sendDraftAction, validateDraftEditAction, type OutboundActionResult } from "@/app/actions";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { UNSUBSCRIBE_LINE } from "@/lib/domain/constants";
import { countWords, splitSentences } from "@/lib/drafting/text";
import type { ValidatorCheck } from "@/lib/drafting/types";
import type { DraftRow } from "@/lib/drafting/view";
import type { OutboundView } from "@/lib/outbound/view";
import { cn } from "@/lib/utils";

export const pill = "inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset";
export const TONE = {
  green: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  red: "bg-red-500/15 text-red-300 ring-red-500/30",
  amber: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  sky: "bg-sky-500/10 text-sky-300 ring-sky-500/20",
  zinc: "bg-zinc-500/10 text-zinc-300 ring-zinc-500/20",
};

export type Message = { ok: boolean; text: string } | null;

export function toMessage(r: OutboundActionResult): Message {
  return r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error };
}

export function StatusLine({ message }: { message: Message }) {
  if (!message) return null;
  return <p role="status" className={cn("border-t px-4 py-2 text-xs break-words", message.ok ? "text-emerald-300" : "text-red-300")}>{message.text}</p>;
}

export function SendModeBadge({ live }: { live: boolean }) {
  return <span className={cn(pill, live ? TONE.red : TONE.amber)}>{live ? "LIVE SEND ON" : "LIVE SEND OFF"}</span>;
}

function SourceLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" title={href} className="inline-flex items-center gap-1 text-sky-300 hover:underline">
      <ExternalLinkIcon className="size-3" aria-hidden />
      {label}
    </a>
  );
}

function ReviewCard({ draft, approver, onDone }: { draft: DraftRow; approver: string; onDone: (m: Message) => void }) {
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [body, setBody] = useState(draft.body ?? "");
  const [checked, setChecked] = useState<{ key: string; checks: ValidatorCheck[] | null }>({ key: `${draft.subject}\0${draft.body}`, checks: draft.validatorChecks });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const key = `${subject}\0${body}`;
  const stale = checked.key !== key;
  useEffect(() => {
    if (!stale) return;
    let active = true;
    const timer = setTimeout(async () => {
      const result = await validateDraftEditAction(draft.id, subject, body).catch(() => null);
      if (active) setChecked({ key, checks: result?.checks ?? null });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [stale, key, draft.id, subject, body]);

  const brief = draft.researchBrief!;
  const words = countWords(body);
  const sentences = splitSentences(body).length;
  const failures = checked.checks?.filter((c) => !c.passed) ?? [];
  const valid = !stale && !!checked.checks && failures.length === 0;
  const edited = subject !== draft.subject || body !== draft.body;
  const named = approver.trim().length >= 2;

  async function act(fn: () => Promise<OutboundActionResult>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      if (r.ok) onDone(toMessage(r));
      else setError(r.error);
    } catch {
      setError("Request failed. Check that the local server is running.");
    } finally {
      setBusy(false);
    }
  }
  const approve = () => act(() => approveDraftAction(draft.id, { approverName: approver, subject, body }));
  const reject = () => act(() => rejectDraftAction(draft.id, { approverName: approver, reason }));

  return (
    <article
      className="grid gap-3 rounded-lg border bg-card p-4"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && valid && named && !rejecting && !draft.blocked) {
          e.preventDefault();
          approve();
        }
      }}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{draft.contact} · {draft.company}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{draft.email} · {brief.contact.title ?? "no title"}</p>
        </div>
        <div className="flex gap-1.5">
          {draft.blocked && <span className={cn(pill, TONE.red)}>No longer eligible</span>}
          {edited && <span className={cn(pill, TONE.sky)}>Edited</span>}
          <span className={cn(pill, stale ? TONE.zinc : valid ? TONE.green : TONE.red)}>{stale ? "Checking…" : valid ? "Valid" : "Invalid"}</span>
        </div>
      </header>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <SourceLink href={brief.signal.sourceUrl} label={`Signal ${brief.signal.date}`} />
        <SourceLink href={brief.proof.url} label={`Proof ${brief.proof.id}`} />
        <span className="text-muted-foreground">{brief.persona.title}</span>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`subject-${draft.id}`} className="text-xs">Subject</Label>
        <Input id={`subject-${draft.id}`} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor={`body-${draft.id}`} className="text-xs">Body</Label>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            <span className={cn(words > brief.voice.maxWords && "text-red-300")}>{words} / {brief.voice.maxWords} words</span>
            {" · "}
            <span className={cn(sentences > brief.voice.maxSentences && "text-red-300")}>{sentences} / {brief.voice.maxSentences} sentences</span>
          </span>
        </div>
        <Textarea id={`body-${draft.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={7} className="text-[13px]" />
        <p className="text-[11px] text-muted-foreground">Added on send: {UNSUBSCRIBE_LINE}</p>
      </div>

      {!stale && !checked.checks && <p className="text-xs text-red-300">Could not validate this draft. Check the brain files.</p>}
      {failures.length > 0 && (
        <ul className="grid gap-1 rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2 font-mono text-[11px] text-red-300">
          {failures.map((f) => <li key={f.id} className="break-words">{f.id}: {f.detail}</li>)}
        </ul>
      )}

      {rejecting ? (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); reject(); }}>
          <Input autoFocus aria-label="Rejection reason" placeholder="Why reject this draft?" value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setRejecting(false)} className="min-w-48 flex-1" />
          <Button type="submit" size="sm" variant="destructive" disabled={busy || !named || !reason.trim()}>Confirm reject</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy || !valid || !named || draft.blocked} onClick={approve} title="Ctrl+Enter">
            <CheckIcon />
            {edited ? "Approve edit" : "Approve"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejecting(true)}>
            <XIcon />
            Reject
          </Button>
          {edited && <Button size="sm" variant="ghost" onClick={() => { setSubject(draft.subject ?? ""); setBody(draft.body ?? ""); }}>Reset</Button>}
        </div>
      )}
      {error && <p role="alert" className="text-xs break-words text-red-300">{error}</p>}
    </article>
  );
}

export function ApprovalQueue({ view }: { view: OutboundView }) {
  const [approver, setApprover] = useState("Ujjwal Dubey");
  const [message, setMessage] = useState<Message>(null);
  const [sending, setSending] = useState<number | null>(null);

  async function send(id: number) {
    if (sending !== null) return;
    if (view.liveSend && !window.confirm("Send this email for real?")) return;
    setSending(id);
    setMessage(null);
    try {
      setMessage(toMessage(await sendDraftAction(id)));
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setSending(null);
    }
  }

  return (
    <div className="grid gap-4">
      <Panel title={`Approval Queue (${view.pending.length})`} action={<SendModeBadge live={view.liveSend} />}>
        <div className="flex flex-wrap items-end gap-4 p-4">
          <div className="grid gap-1.5">
            <Label htmlFor="approver" className="text-xs">Approver name</Label>
            <Input id="approver" value={approver} onChange={(e) => setApprover(e.target.value)} className="w-64" maxLength={100} />
          </div>
          <p className="pb-2 text-[11px] text-muted-foreground">
            {view.sentToday} / {view.maxPerDay} sends today (UTC). Ctrl+Enter approves the draft you are editing.
          </p>
        </div>
        <StatusLine message={message} />
      </Panel>

      {view.pending.length === 0 ? (
        <div className="rounded-lg border bg-card"><EmptyState title="Queue is clear" hint="New pending drafts appear here." /></div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {view.pending.map((d) => <ReviewCard key={d.id} draft={d} approver={approver} onDone={setMessage} />)}
        </div>
      )}

      <Panel title={`Approved, ready to send (${view.approved.length})`}>
        {view.approved.length === 0 ? (
          <EmptyState title="Nothing waiting" hint="Approved drafts wait here until you send them." />
        ) : (
          <ul className="divide-y">
            {view.approved.map((d) => (
              <li key={d.id} className="grid gap-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{d.approval.editedSubject ?? d.subject}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {d.contact} · {d.company} · approved by {d.approval.approverName} at <span className="font-mono">{d.approval.decidedAt.slice(0, 16).replace("T", " ")}Z</span>
                    </p>
                  </div>
                  {d.send ? (
                    <span className={cn(pill, TONE.red)} title={d.send.errorMessage ?? ""}>Send failed</span>
                  ) : (
                    <Button size="sm" variant={view.liveSend ? "destructive" : "outline"} disabled={sending !== null} onClick={() => send(d.id)}>
                      <SendIcon />
                      {sending === d.id ? "Sending…" : view.liveSend ? "Send (Live)" : "Send (Dry-run)"}
                    </Button>
                  )}
                </div>
                {d.blocked && <p className="text-xs text-red-300">This contact is no longer eligible, so the send will be blocked.</p>}
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">Preview</summary>
                  <p className="mt-2 rounded-md border bg-background/40 p-3 break-words whitespace-pre-wrap">{`${d.approval.editedBody ?? d.body}\n\n${UNSUBSCRIBE_LINE}`}</p>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
