"use client";

import { useEffect, useState } from "react";
import { ExternalLinkIcon, RadarIcon } from "lucide-react";
import { loadAccountDetailAction, type AccountDetail, type SignalActionResult } from "@/app/actions";
import { EmptyState, OutcomeBadge } from "@/components/outcome-badge";
import { RawLogViewer } from "@/components/raw-log-viewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Signal } from "@/lib/db";
import { SCORE_MAX } from "@/lib/scoring/signals";

function ScoreBar({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono">{value}/{max}</span>
      </div>
      <div className="h-1 rounded bg-muted">
        <div className="h-1 rounded bg-primary" style={{ width: `${(value / max) * 100}%` }} />
      </div>
    </div>
  );
}

function SignalCard({ signal }: { signal: Signal }) {
  const scored = signal.totalScore !== null;
  return (
    <li className="grid gap-2 rounded-md border bg-card p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[11px] text-muted-foreground">{signal.signalType} · {signal.signalDate}</p>
          <p className="mt-0.5 text-sm">{signal.description}</p>
        </div>
        <span className="shrink-0 text-lg font-semibold tabular-nums">{scored ? signal.totalScore : "—"}</span>
      </div>
      {scored ? (
        <div className="grid grid-cols-4 gap-2">
          <ScoreBar label="Fit" value={signal.fitScore ?? 0} max={SCORE_MAX.fit} />
          <ScoreBar label="Timing" value={signal.timingScore ?? 0} max={SCORE_MAX.timing} />
          <ScoreBar label="Strength" value={signal.strengthScore ?? 0} max={SCORE_MAX.strength} />
          <ScoreBar label="Source" value={signal.sourceScore ?? 0} max={SCORE_MAX.source} />
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">Not scored.</p>
      )}
      {signal.whyNow && <p className="rounded bg-primary/10 px-2 py-1.5 text-xs break-words">{signal.whyNow}</p>}
      <a href={signal.sourceUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <span className="truncate">{signal.sourceUrl}</span>
        <ExternalLinkIcon className="size-3 shrink-0" />
      </a>
    </li>
  );
}

export function SignalsDrawer({
  accountId,
  version,
  tracing,
  traceResult,
  canTrace,
  onTrace,
  onClose,
}: {
  accountId: number | null;
  version: number;
  tracing: boolean;
  traceResult: SignalActionResult | null;
  canTrace: boolean;
  onTrace: (id: number) => void;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (accountId === null) return;
    let cancelled = false;
    loadAccountDetailAction(accountId)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setError(d ? null : "Account not found.");
      })
      .catch(() => !cancelled && setError("Could not load account."));
    return () => {
      cancelled = true;
    };
  }, [accountId, version]);

  const current = detail && detail.account.id === accountId ? detail : null;
  const rejected = traceResult?.ok ? traceResult.report.items.filter((i) => i.outcome !== "created") : [];

  return (
    <Dialog open={accountId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-0 right-0 left-auto flex h-dvh max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-xl">
        <div className="border-b px-5 py-4 pr-12">
          <DialogTitle>{current?.account.name ?? "Account"}</DialogTitle>
          <DialogDescription className="mt-1 font-mono text-xs">{current?.account.domain ?? "Loading…"}</DialogDescription>
        </div>
        <div className="grid flex-1 content-start gap-5 overflow-y-auto p-5">
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          {current && (
            <>
              {current.account.icpFitScore !== null && (
                <div className="text-xs">
                  <p className="font-medium">ICP fit {current.account.icpFitScore}/100</p>
                  {current.account.icpFitReasoning && <p className="mt-1 text-muted-foreground">{current.account.icpFitReasoning}</p>}
                </div>
              )}
              <section className="grid gap-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium">Signals ({current.signals.length})</h3>
                  <Button size="sm" variant="secondary" disabled={tracing || !canTrace} onClick={() => onTrace(current.account.id)}>
                    <RadarIcon />
                    {tracing ? "Tracing…" : "Trace Signals"}
                  </Button>
                </div>
                {traceResult && (
                  <div role="status" className="grid gap-1 rounded-md border px-3 py-2 text-xs">
                    {!traceResult.ok ? (
                      <span className="text-red-300">{traceResult.error}</span>
                    ) : traceResult.report.status !== "ok" ? (
                      <span className="text-red-300">{traceResult.report.reason}</span>
                    ) : (
                      <>
                        <span className="text-muted-foreground">
                          {traceResult.summary.run.createdCount} new · {traceResult.summary.run.duplicateCount} duplicate ·{" "}
                          {traceResult.summary.run.rejectedCount} rejected · {traceResult.summary.callsRemaining}/{traceResult.summary.callLimit} calls left
                        </span>
                        {rejected.map((item, i) => (
                          <span key={i} className="flex items-center gap-2">
                            <OutcomeBadge outcome={item.outcome} />
                            <span className="text-muted-foreground">{item.label}: {item.reason}</span>
                          </span>
                        ))}
                      </>
                    )}
                  </div>
                )}
                {current.signals.length === 0 ? (
                  <EmptyState title="No signals yet" hint="Run Trace Signals to look for dated public buying signals." />
                ) : (
                  <ul className="grid gap-2">{current.signals.map((s) => <SignalCard key={s.id} signal={s} />)}</ul>
                )}
              </section>
              <section className="grid gap-2">
                <h3 className="text-sm font-medium">Raw provider responses</h3>
                {current.rawLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No provider calls recorded for this account.</p>
                ) : (
                  current.rawLogs.map((log) => <RawLogViewer key={log.id} log={log} />)
                )}
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
