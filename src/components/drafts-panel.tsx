"use client";

import { useState } from "react";
import { ChevronDownIcon, ExternalLinkIcon, PenLineIcon } from "lucide-react";
import { generateDraftAction, previewDraftStylesAction, queuePreviewDraftAction } from "@/app/actions";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { WritingStylePanel } from "@/components/writing-style-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { STYLE_PRESETS, type StylePreset } from "@/lib/domain/constants";
import type { StylePreview } from "@/lib/drafting/engine";
import type { ResearchBrief } from "@/lib/drafting/types";
import type { DraftRow, DraftsView } from "@/lib/drafting/view";
import { cn } from "@/lib/utils";

const pill = "inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset";
const GREEN = "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20";
const RED = "bg-red-500/15 text-red-300 ring-red-500/30";
const AMBER = "bg-amber-500/10 text-amber-300 ring-amber-500/20";
const SKY = "bg-sky-500/10 text-sky-300 ring-sky-500/20";

function ProviderBadge({ name, model }: { name: string; model: string }) {
  if (name === "gate") return <span className={cn(pill, "bg-zinc-500/10 text-zinc-300 ring-zinc-500/20")}>Pre-draft gate</span>;
  if (name === "dry-run") return <span className={cn(pill, AMBER)}>Dry-run</span>;
  return <span className={cn(pill, SKY)} title={model}>Live · {name}</span>;
}

function Link({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" title={href} className="inline-flex min-w-0 items-center gap-1 text-sky-300 hover:underline">
      <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
    </a>
  );
}

function BriefBody({ brief }: { brief: ResearchBrief }) {
  const rows: [string, React.ReactNode][] = [
    ["Company", `${brief.company.name} · ${brief.company.domain}${brief.company.segment ? ` · ${brief.company.segment}` : ""}`],
    ["Contact", <span key="c" className="flex flex-wrap gap-x-2">{brief.contact.name}, {brief.contact.title ?? "no title"} <Link href={brief.contact.sourceUrl} label="source" /></span>],
    ["Persona", `${brief.persona.title} (${brief.persona.matched ? `matched "${brief.persona.matchedKeyword}"` : "fallback"}). Cares about ${brief.persona.caresAbout.join(", ")}.`],
    ["Signal", <span key="s" className="grid gap-1"><span>{brief.signal.whyNow}</span><Link href={brief.signal.sourceUrl} label={brief.signal.sourceUrl} /></span>],
    ["Proof", <span key="p" className="grid gap-1"><span>{brief.proof.claim}</span><Link href={brief.proof.url} label={brief.proof.url} /><span className="text-muted-foreground">{brief.proof.reason}</span></span>],
    ["Voice", `At most ${brief.voice.maxWords} words and ${brief.voice.maxSentences} sentences. Banned: ${brief.voice.bannedPhrases.join(", ")}.`],
  ];
  return (
    <dl className="grid gap-2 text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="grid gap-0.5 sm:grid-cols-[5rem_1fr] sm:gap-3">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
      <p className="font-mono text-[11px] text-muted-foreground">Brain {brief.brainVersion}</p>
    </dl>
  );
}

function DraftCard({ draft, onBrief }: { draft: DraftRow; onBrief: (d: DraftRow) => void }) {
  const brief = draft.researchBrief;
  return (
    <article className="grid gap-3 rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{draft.contact ? `${draft.contact} · ` : ""}{draft.company}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{draft.email ?? draft.domain}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {draft.blocked && <span className={cn(pill, RED)}>No longer eligible</span>}
          <ProviderBadge name={draft.providerName} model={draft.modelName} />
          <span className={cn(pill, SKY)}>{draft.stylePreset}</span>
          <span className={cn(pill, draft.status === "dropped" || draft.status === "rejected" ? RED : draft.status === "pending_review" ? GREEN : SKY)}>{draft.status}</span>
        </div>
      </header>

      {draft.dropReason && <p className="rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2 font-mono text-[11px] break-words text-red-300">{draft.dropReason}</p>}

      {draft.body && (
        <div className="grid gap-2 rounded-md border bg-background/40 p-3">
          <p className="text-xs"><span className="text-muted-foreground">Subject </span><span className="font-medium">{draft.subject}</span></p>
          <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap">{draft.body}</p>
        </div>
      )}

      {brief && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          {draft.wordCount !== null && <span className="font-mono tabular-nums">{draft.wordCount} / {brief.voice.maxWords} words</span>}
          {draft.sentenceCount !== null && <span className="font-mono tabular-nums">{draft.sentenceCount} / {brief.voice.maxSentences} sentences</span>}
          {draft.citedSignalUrl && <Link href={draft.citedSignalUrl} label={`Signal ${brief.signal.date}`} />}
          {draft.citedProofUrl && <Link href={draft.citedProofUrl} label={`Proof ${brief.proof.id}`} />}
        </div>
      )}

      {draft.validatorChecks && (
        <ul className="flex flex-wrap gap-1" aria-label="Validator checks">
          {draft.validatorChecks.map((c) => (
            <li key={c.id} title={c.detail} className={cn(pill, c.passed ? GREEN : RED)}>
              <span aria-hidden>{c.passed ? "✓" : "✕"}</span>
              {c.label}
              <span className="sr-only">{c.passed ? "passed" : `failed: ${c.detail}`}</span>
            </li>
          ))}
        </ul>
      )}

      {brief && (
        <details className="group rounded-md border">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-medium">
            Research Brief
            <ChevronDownIcon className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="grid gap-3 border-t p-3">
            <BriefBody brief={brief} />
            <Button size="sm" variant="outline" className="justify-self-start" onClick={() => onBrief(draft)}>Open in drawer</Button>
          </div>
        </details>
      )}
    </article>
  );
}

export function DraftsPanel({ view }: { view: DraftsView }) {
  const [filter, setFilter] = useState<"pending_review" | "reviewed" | "dropped">("pending_review");
  const [pending, setPending] = useState<number | "all" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [briefOf, setBriefOf] = useState<DraftRow | null>(null);
  const [compare, setCompare] = useState<{ personId: number; accountId: number; contact: string } | null>(null);
  const [left, setLeft] = useState<StylePreset>("direct_founder");
  const [right, setRight] = useState<StylePreset>("technical_peer");
  const [previews, setPreviews] = useState<StylePreview[] | null>(null);
  const [comparing, setComparing] = useState(false);

  const group = (d: DraftRow) => (d.status === "pending_review" || d.status === "dropped" ? d.status : "reviewed");
  const count = (s: typeof filter) => view.drafts.filter((d) => group(d) === s).length;
  const rows = view.drafts.filter((d) => group(d) === filter);
  const disabled = pending !== null || !!view.provider.error;

  async function generate(personId: number | null) {
    if (disabled) return;
    setPending(personId ?? "all");
    setMessage(null);
    try {
      const r = await generateDraftAction(personId);
      if (!r.ok) setMessage({ ok: false, text: r.error });
      else {
        const parts = [`${r.pending} pending review`, `${r.dropped} dropped`, ...(r.skipped ? [`${r.skipped} skipped at cap`] : [])];
        setMessage({ ok: r.pending > 0, text: `${parts.join(", ")}.${r.reasons.length ? ` ${r.reasons.join(" | ")}` : ""}` });
        if (r.pending === 0 && r.dropped > 0) setFilter("dropped");
      }
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setPending(null);
    }
  }

  const stat = (label: string, value: number, tone: string, hint?: string) => (
    <div className="rounded-md border px-3 py-2">
      <span className="block text-[11px] text-muted-foreground">{label}</span>
      <span className={cn("text-xl font-semibold tabular-nums", tone)}>{value}</span>
      {hint && <span className="block text-[11px] text-muted-foreground sm:ml-2 sm:inline">{hint}</span>}
    </div>
  );

  async function runCompare() {
    if (!compare) return;
    setComparing(true);
    setMessage(null);
    try {
      const result = await previewDraftStylesAction(compare.accountId, compare.personId, [left, right]);
      if (!result.ok) setMessage({ ok: false, text: result.error });
      else setPreviews(result.previews);
    } catch {
      setMessage({ ok: false, text: "Preview failed. Check that the local server is running." });
    } finally {
      setComparing(false);
    }
  }

  async function queueWinner(preset: StylePreset) {
    if (!compare) return;
    setPending(compare.personId);
    try {
      const r = await queuePreviewDraftAction(compare.accountId, compare.personId, preset);
      if (!r.ok) setMessage({ ok: false, text: r.error });
      else {
        setMessage({ ok: r.pending > 0, text: r.pending ? `Queued ${preset} for review.` : r.reasons.join(" | ") || "Could not queue that style." });
        setCompare(null);
        setPreviews(null);
      }
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="grid gap-4">
      <WritingStylePanel voice={view.voice} examples={view.examples} />
      <Panel title="Drafts" action={<ProviderBadge name={view.provider.name} model={view.provider.model} />}>
        <div className="grid grid-cols-3 gap-2 p-4">
          {stat("Pending Review", count("pending_review"), "text-emerald-300")}
          {stat("Dropped", count("dropped"), "text-red-300")}
          {stat("Cap Remaining", view.capRemaining, "", `of ${view.cap} in last run`)}
        </div>
        <p className="px-4 pb-3 text-[11px] text-muted-foreground">
          {view.provider.error ?? (view.provider.live ? `Live drafts use ${view.provider.model}.` : "Dry-run drafts are assembled from the brief with no API calls.")} Review drafts in the Approval Queue.
        </p>
        {message && <p role="status" className={cn("border-t px-4 py-2 text-xs break-words", message.ok ? "text-emerald-300" : "text-amber-300")}>{message.text}</p>}
      </Panel>

      <Panel
        title={`Eligible contacts (${view.targets.length})`}
        action={
          <Button size="sm" variant="outline" disabled={disabled || view.targets.length === 0} onClick={() => generate(null)}>
            {pending === "all" ? "Generating…" : `Generate up to ${view.cap}`}
          </Button>
        }
      >
        {view.targets.length === 0 ? (
          <EmptyState title="No eligible contacts" hint="Contacts need a shortlisted account, a valid email, a dated signal and no existing draft." />
        ) : (
          <ul className="max-h-72 divide-y overflow-y-auto">
            {view.targets.map((t) => (
              <li key={t.personId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
                <div className="min-w-0">
                  <p className="font-medium">{t.contact}{t.title ? <span className="font-normal text-muted-foreground"> · {t.title}</span> : null}</p>
                  <p className="text-[11px] text-muted-foreground">{t.company} <span className="font-mono">{t.domain}</span> · signal {t.signalDate}</p>
                </div>
                <div className="flex items-center gap-2">
                  <ProviderBadge name={view.provider.name} model={view.provider.model} />
                  <Button size="sm" variant="outline" disabled={disabled} onClick={() => { setCompare({ personId: t.personId, accountId: t.accountId, contact: t.contact }); setPreviews(null); }}>
                    Compare Styles
                  </Button>
                  <Button size="sm" disabled={disabled} onClick={() => generate(t.personId)} aria-label={`Generate Draft for ${t.contact}`}>
                    <PenLineIcon />
                    {pending === t.personId ? "Generating…" : "Generate Draft"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="flex gap-1" role="group" aria-label="Draft filter">
        {(["pending_review", "reviewed", "dropped"] as const).map((s) => (
          <Button key={s} size="sm" variant={filter === s ? "secondary" : "ghost"} aria-pressed={filter === s} onClick={() => setFilter(s)}>
            {{ pending_review: "Pending Review", reviewed: "Reviewed", dropped: "Dropped" }[s]} <span className="font-mono tabular-nums text-muted-foreground">{count(s)}</span>
          </Button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState
            title={{ pending_review: "No drafts yet", reviewed: "Nothing reviewed", dropped: "Nothing dropped" }[filter]}
            hint={{ pending_review: "Generate a draft for an eligible contact.", reviewed: "Approved, rejected and sent drafts appear here.", dropped: "Dropped opportunities appear here with their reason." }[filter]}
          />
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {rows.map((d) => <DraftCard key={d.id} draft={d} onBrief={setBriefOf} />)}
        </div>
      )}

      <Dialog open={!!compare} onOpenChange={(o) => { if (!o) { setCompare(null); setPreviews(null); } }}>
        <DialogContent className="max-w-4xl">
          <DialogTitle>Compare styles</DialogTitle>
          <DialogDescription className="text-xs">{compare?.contact}. Previews stay off the Approval Queue until you queue one.</DialogDescription>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <select aria-label="Left style" value={left} onChange={(e) => setLeft(e.target.value as StylePreset)} className="h-8 rounded-md border bg-background px-2 text-xs">
              {STYLE_PRESETS.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
            <select aria-label="Right style" value={right} onChange={(e) => setRight(e.target.value as StylePreset)} className="h-8 rounded-md border bg-background px-2 text-xs">
              {STYLE_PRESETS.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
            <Button size="sm" disabled={comparing} onClick={runCompare}>{comparing ? "Comparing…" : "Preview"}</Button>
          </div>
          {previews && (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {previews.map((preview) => (
                <article key={preview.preset} className="grid gap-2 rounded-md border p-3">
                  <p className="text-xs font-medium">{preview.preset} · {preview.validation.ok ? "Valid" : "Invalid"} · {preview.validation.wordCount} words</p>
                  <p className="text-xs"><span className="text-muted-foreground">Subject </span>{preview.candidate.subject}</p>
                  <p className="text-[13px] whitespace-pre-wrap">{preview.candidate.body}</p>
                  <Button size="sm" disabled={!preview.validation.ok || pending !== null} onClick={() => queueWinner(preview.preset)}>Queue this style</Button>
                </article>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!briefOf} onOpenChange={(o) => !o && setBriefOf(null)}>
        <DialogContent className="top-0 right-0 left-auto flex h-dvh max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-xl">
          {briefOf?.researchBrief && (
            <>
              <div className="border-b px-5 py-4 pr-12">
                <DialogTitle>Cited Research Brief</DialogTitle>
                <DialogDescription className="mt-1 text-xs">{briefOf.contact} · {briefOf.domain}</DialogDescription>
              </div>
              <div className="flex-1 overflow-y-auto p-5"><BriefBody brief={briefOf.researchBrief} /></div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
