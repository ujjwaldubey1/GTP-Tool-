"use client";

import { useEffect, useState } from "react";
import { loadEventsAction } from "@/app/actions";
import { EmptyState, OutcomeBadge, Panel } from "@/components/outcome-badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EventLogEntry } from "@/lib/db";
import { OUTCOMES, type Outcome } from "@/lib/domain/constants";

function summary(event: EventLogEntry): string {
  const d = event.details;
  const parts: string[] = [];
  if (typeof d.row === "number") parts.push(`row ${d.row}`);
  if (typeof d.reason === "string") parts.push(d.reason);
  else if (event.action === "run.start") {
    const detail = d.fileName ?? d.query ?? d.target ?? d.operation;
    parts.push(`${d.kind}${detail ? ` · ${detail}` : ""}`);
  }
  else if (event.action === "run.finish") {
    parts.push(
      `${d.createdCount} created, ${d.duplicateCount} duplicate, ${d.suppressedCount} suppressed, ${d.rejectedCount} rejected`,
    );
  } else if (event.action === "export.csv") parts.push(`${d.accounts} accounts, ${d.events} events`);
  if (event.outcome === "rejected" && typeof d.domain === "string" && d.domain) parts.push(d.domain);
  return parts.join(" · ");
}

export function Timeline({
  initial,
  counts,
}: {
  initial: EventLogEntry[];
  counts: Partial<Record<Outcome, number>>;
}) {
  const [filter, setFilter] = useState<Outcome | "all">("all");
  const [filtered, setFiltered] = useState<{ key: string; events: EventLogEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${filter}:${initial[0]?.id ?? 0}`;

  useEffect(() => {
    if (filter === "all") return;
    let cancelled = false;
    loadEventsAction(filter)
      .then((events) => {
        if (!cancelled) {
          setFiltered({ key, events });
          setError(null);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Could not load events.");
      });
    return () => {
      cancelled = true;
    };
  }, [filter, key]);

  const loading = filter !== "all" && filtered?.key !== key && !error;
  const events = filter === "all" ? initial : loading ? [] : (filtered?.events ?? []);

  return (
    <Panel
      title="Activity"
      action={
        <Select
          value={filter}
          onValueChange={(v) => {
            setError(null);
            setFilter(v as Outcome | "all");
          }}
        >
          <SelectTrigger size="sm" aria-label="Filter by outcome" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All outcomes</SelectItem>
            {OUTCOMES.map((o) => (
              <SelectItem key={o} value={o}>
                {o} ({counts[o] ?? 0})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {error ? (
        <p role="alert" className="px-4 py-3 text-sm text-red-300">{error}</p>
      ) : loading ? (
        <p className="px-4 py-10 text-center text-xs text-muted-foreground">Loading…</p>
      ) : events.length === 0 ? (
        <EmptyState
          title={filter === "all" ? "No activity yet" : `No ${filter} events`}
          hint={filter === "all" ? "Imports, suppressions and failures will appear here." : "Try another outcome filter."}
        />
      ) : (
        <ol className="max-h-[32rem] divide-y overflow-y-auto">
          {events.map((event) => (
            <li key={event.id} className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-0.5 px-4 py-2 text-xs sm:grid-cols-[9.5rem_5.5rem_8.5rem_1fr_auto] sm:items-center">
              <time dateTime={event.timestamp} className="col-span-2 font-mono text-[11px] text-muted-foreground sm:col-span-1">
                {event.timestamp.slice(0, 19).replace("T", " ")}Z
              </time>
              <span><OutcomeBadge outcome={event.outcome} /></span>
              <span className="font-mono text-[11px] text-muted-foreground">{event.action}</span>
              <span className="col-span-2 min-w-0 break-words sm:col-span-1">{summary(event)}</span>
              <span className="col-span-2 text-muted-foreground sm:col-span-1 sm:text-right">
                {event.runId ? `run #${event.runId} · ` : ""}
                {event.actor}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
