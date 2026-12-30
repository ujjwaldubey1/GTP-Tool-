"use client";

import { useEffect, useState } from "react";
import { ExternalLinkIcon, RouteIcon } from "lucide-react";
import { loadTrailAction, type EnrichActionResult } from "@/app/actions";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { EnrichmentAttempt, Person } from "@/lib/db";
import type { ContactabilityResult } from "@/lib/domain/contactability";
import type { BounceHealth } from "@/lib/enrichment/bounce-health";
import { cn } from "@/lib/utils";

export type ContactRow = Person & { company: string; domain: string; contactability: ContactabilityResult };

const TONES: Record<string, string> = {
  valid: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  ELIGIBLE: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  hit: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  catch_all: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  unknown: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  HOLD: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  skipped: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  cap_reached: "bg-orange-500/10 text-orange-300 ring-orange-500/20",
  invalid: "bg-red-500/15 text-red-300 ring-red-500/30",
  DROP_EMAIL: "bg-red-500/15 text-red-300 ring-red-500/30",
  error: "bg-red-500/15 text-red-300 ring-red-500/30",
  BLOCKED: "bg-violet-500/10 text-violet-300 ring-violet-500/20",
};

function Pill({ tone, label }: { tone: string; label?: string }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset", TONES[tone] ?? "bg-zinc-500/10 text-zinc-300 ring-zinc-500/20")}>
      {label ?? tone}
    </span>
  );
}

function VerificationBadge({ person }: { person: Person }) {
  const status = !person.email && person.droppedEmail ? "invalid" : person.emailVerificationStatus;
  return <Pill tone={status} label={status === "catch_all" ? "catch_all (HOLD)" : status} />;
}

export function BounceHealthCard({ health }: { health: BounceHealth }) {
  return (
    <div className="rounded-lg border bg-card px-4 py-3" title={`${health.valid} valid, ${health.catchAll} catch_all, ${health.invalid} invalid, ${health.unknown} unknown`}>
      <p className="text-xs text-muted-foreground">Bounce health</p>
      <p className={cn("mt-1 flex items-center gap-2 text-2xl font-semibold tabular-nums tracking-tight", health.warning ? "text-amber-300" : "text-emerald-300")}>
        <span aria-hidden className={cn("size-2 rounded-full", health.warning ? "bg-amber-400" : "bg-emerald-400")} />
        {(health.rate * 100).toFixed(1)}%
      </p>
      <p className="text-[11px] text-muted-foreground">
        {health.warning ? "At or above 2%" : `${health.basis} · ${health.verified} verified`}
      </p>
    </div>
  );
}

function Trail({ attempts }: { attempts: EnrichmentAttempt[] }) {
  if (attempts.length === 0) return <p className="text-xs text-muted-foreground">No enrichment attempts recorded.</p>;
  return (
    <ol className="grid gap-2">
      {attempts.map((a) => (
        <li key={a.id} className="rounded-md border bg-card text-xs">
          <details>
            <summary className="grid cursor-pointer gap-1 px-3 py-2 select-none">
              <span className="flex items-center gap-2">
                <Pill tone={a.verdict ?? a.status} label={a.verdict ?? a.status} />
                <span className="font-medium">{a.providerName}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{a.stage}</span>
                <span className="ml-auto text-[11px] text-muted-foreground">raw</span>
              </span>
              <span className="break-words">{a.resultSummary}</span>
              <span className="font-mono text-[11px] text-muted-foreground">run #{a.runId} · {a.createdAt.slice(0, 19).replace("T", " ")}Z</span>
            </summary>
            <pre className="max-h-72 overflow-auto border-t p-3 font-mono text-[11px] whitespace-pre-wrap break-all">
              {a.rawResponse == null ? "No raw response." : JSON.stringify(a.rawResponse, null, 2)}
            </pre>
          </details>
        </li>
      ))}
    </ol>
  );
}

function Drawer({ open, onClose, title, subtitle, children }: { open: boolean; onClose: () => void; title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-0 right-0 left-auto flex h-dvh max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-xl">
        <div className="border-b px-5 py-4 pr-12">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="mt-1 text-xs">{subtitle}</DialogDescription>
        </div>
        <div className="grid flex-1 content-start gap-4 overflow-y-auto p-5">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

export function ContactsPanel({ contacts }: { contacts: ContactRow[] }) {
  const [selected, setSelected] = useState<ContactRow | null>(null);
  const [trail, setTrail] = useState<{ id: number; attempts: EnrichmentAttempt[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    loadTrailAction(selected.id)
      .then((attempts) => !cancelled && (setTrail({ id: selected.id, attempts }), setError(null)))
      .catch(() => !cancelled && setError("Could not load the waterfall trail."));
    return () => {
      cancelled = true;
    };
  }, [selected]);

  return (
    <Panel title={`Contacts${contacts.length ? ` (${contacts.length})` : ""}`}>
      {contacts.length === 0 ? (
        <EmptyState title="No contacts yet" hint="Run Qualification, then use Enrich Contacts on a shortlisted account." />
      ) : (
        <div className="max-h-[28rem] overflow-auto">
          <Table className="text-xs">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Person</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Verification</TableHead>
                <TableHead>Contactability</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {contacts.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="pl-4">
                    <div className="font-medium">{c.name}</div>
                    <div className="text-[11px] text-muted-foreground">{c.title ?? "—"}</div>
                  </TableCell>
                  <TableCell>
                    <div>{c.company}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{c.domain}</div>
                  </TableCell>
                  <TableCell className="font-mono text-[11px]">{c.email ?? "—"}</TableCell>
                  <TableCell><VerificationBadge person={c} /></TableCell>
                  <TableCell><Pill tone={c.contactability.status} /></TableCell>
                  <TableCell>
                    <a href={c.sourceUrl} target="_blank" rel="noreferrer noopener" title={c.sourceUrl} className="inline-flex max-w-28 items-center gap-1 text-muted-foreground hover:text-foreground">
                      <span className="truncate">{c.sourceUrl.replace(/^https?:\/\//, "")}</span>
                      <ExternalLinkIcon className="size-3 shrink-0" />
                    </a>
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <Button size="xs" variant="outline" onClick={() => setSelected(c)} aria-label={`Waterfall trail for ${c.name}`}>
                      <RouteIcon />
                      Trail
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Drawer open={selected !== null} onClose={() => setSelected(null)} title={`Waterfall trail: ${selected?.name ?? ""}`} subtitle={selected ? `${selected.company} · checked ${selected.checkedAt.slice(0, 10)}` : ""}>
        {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : trail && trail.id === selected?.id ? <Trail attempts={trail.attempts} /> : <p className="text-xs text-muted-foreground">Loading…</p>}
      </Drawer>
    </Panel>
  );
}

export function EnrichmentResultDrawer({ result, pending, onClose }: { result: EnrichActionResult | null; pending: boolean; onClose: () => void }) {
  const report = result?.ok ? result.report : null;
  return (
    <Drawer
      open={pending || result !== null}
      onClose={onClose}
      title={report?.dryRun ? "Enrichment dry run" : "Contact enrichment"}
      subtitle={pending ? "Finding and verifying contacts…" : report ? `${report.reason} · ${report.enrichmentsUsed}/${report.enrichmentLimit} enrichments used` : "Enrichment failed"}
    >
      {result && !result.ok && <p role="alert" className="text-sm text-red-300">{result.error}</p>}
      {report?.dryRun && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Dry run with fictional fixture data. Nothing was saved and no provider was called.
        </p>
      )}
      {report && report.status !== "ok" && <p role="alert" className="text-sm text-red-300">{report.reason}</p>}
      {report?.status === "ok" && report.people.length === 0 && <EmptyState title="No decision-makers found" hint="The provider returned no usable people for this account." />}
      {report?.rejectedPeople.map((r, i) => (
        <p key={i} className="text-xs text-orange-300">Rejected {r.name || "(unnamed)"}: {r.reason}</p>
      ))}
      {report?.discovery && <Trail attempts={[report.discovery]} />}
      {report?.people.map(({ person, contactability, trail }) => (
        <details key={person.id} open className="rounded-md border p-3">
          <summary className="cursor-pointer list-none">
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0">
                <span className="block text-sm font-medium">{person.name}</span>
                <span className="block text-xs text-muted-foreground">{person.title ?? "—"} · <span className="font-mono">{person.email ?? "—"}</span></span>
              </span>
              <span className="flex shrink-0 gap-1">
                <VerificationBadge person={person} />
                <Pill tone={contactability.status} />
              </span>
            </span>
          </summary>
          <div className="mt-2 grid gap-2">
            <a href={person.sourceUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
              <span className="truncate">{person.sourceUrl.replace(/^https?:\/\//, "")}</span>
              <ExternalLinkIcon className="size-3 shrink-0" />
            </a>
            <Trail attempts={trail} />
          </div>
        </details>
      ))}
    </Drawer>
  );
}
