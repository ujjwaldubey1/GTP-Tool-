"use client";

import { useState, useTransition } from "react";
import { SparklesIcon } from "lucide-react";
import { discoverAction, loadRawLogAction, type DiscoveryActionResult } from "@/app/actions";
import { EmptyState, OutcomeBadge, Panel } from "@/components/outcome-badge";
import { RawLogViewer } from "@/components/raw-log-viewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ProviderRawLog } from "@/lib/db";

export type ProviderStatus = {
  name: string;
  ready: boolean;
  reason: string | null;
  maxCallsPerRun: number;
  maxAccountsPerDiscovery: number;
};

export function DiscoverPanel({ provider, onOpenAccount, placeholder = "B2B SaaS startups hiring engineers in 2026" }: { provider: ProviderStatus; onOpenAccount: (id: number) => void; placeholder?: string }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<DiscoveryActionResult | null>(null);
  const [rawLog, setRawLog] = useState<ProviderRawLog | null>(null);
  const [pending, startTransition] = useTransition();
  const words = query.trim().split(/\s+/).filter(Boolean).length;
  const valid = words >= 4 && words <= 8;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setRawLog(null);
    startTransition(async () => {
      try {
        const next = await discoverAction(query);
        setResult(next);
        if (next.ok && next.report.rawLogId) setRawLog(await loadRawLogAction(next.report.rawLogId));
      } catch {
        setResult({ ok: false, error: "Request failed. Check that the local server is running." });
      }
    });
  }

  const summary = result?.ok ? result.summary : null;
  const report = result?.ok ? result.report : null;
  const error = result && !result.ok ? result.error : report && report.status !== "ok" ? report.reason : null;

  return (
    <Panel
      title="Discover"
      action={
        <span className="font-mono text-[11px] text-muted-foreground">
          {summary
            ? `${summary.callsRemaining}/${summary.callLimit} calls left in run #${summary.run.id}`
            : `${provider.maxCallsPerRun} calls/run · ${provider.maxAccountsPerDiscovery} accounts max`}
        </span>
      }
    >
      <form onSubmit={submit} className="grid gap-2 border-b p-4">
        <div className="flex gap-2">
          <Input
            aria-label="Discovery query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            maxLength={200}
          />
          <Button type="submit" disabled={pending || !provider.ready || !valid}>
            <SparklesIcon />
            {pending ? "Searching…" : "Discover"}
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {provider.ready
            ? `Use 4–8 keywords describing stage, geography, technology, use case or persona (${words} entered).`
            : `Discovery unavailable: ${provider.reason}.`}
        </p>
      </form>
      {error && <p role="alert" className="px-4 py-3 text-sm text-red-300">{error}</p>}
      {!result && (
        <EmptyState title="No discovery run yet" hint={`Results from ${provider.name} are checked against suppression, validated and deduplicated before saving.`} />
      )}
      {summary && report && (
        <div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
            <span>Run #{summary.run.id}</span>
            <span>{summary.run.createdCount} created</span>
            <span>{summary.run.duplicateCount} duplicate</span>
            <span>{summary.run.suppressedCount} suppressed</span>
            <span>{summary.run.rejectedCount} rejected</span>
          </div>
          {report.status === "ok" && report.items.length === 0 && (
            <EmptyState title="No companies returned" hint="Try a different set of keywords." />
          )}
          <ul className="max-h-72 divide-y overflow-y-auto">
            {report.items.map((item, i) => (
              <li key={`${item.label}-${i}`} className="grid grid-cols-[5.5rem_1fr_auto] items-start gap-2 px-4 py-2 text-xs">
                <span><OutcomeBadge outcome={item.outcome} /></span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.record?.name ?? item.label}</span>
                  <span className="block text-muted-foreground">{item.reason}</span>
                </span>
                {item.record && (
                  <Button size="xs" variant="ghost" onClick={() => onOpenAccount(item.record!.id)}>
                    {item.record.icpFitScore !== null ? `Fit ${item.record.icpFitScore}` : "Open"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {rawLog && <div className="border-t p-3"><RawLogViewer log={rawLog} /></div>}
        </div>
      )}
    </Panel>
  );
}
