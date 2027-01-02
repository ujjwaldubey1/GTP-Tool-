"use client";

import { useEffect, useState } from "react";
import { ArrowRightIcon, PlayIcon, RefreshCwIcon } from "lucide-react";
import { runMondayDryRunAction } from "@/app/actions";
import { pill, SendModeBadge, StatusLine, TONE, toMessage, type Message } from "@/components/approval-queue";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { WebhookStatus } from "@/lib/domain/constants";
import type { HealthReport } from "@/lib/production/health";
import type { ProductionView } from "@/lib/production/view";
import { cn } from "@/lib/utils";

const BOUNCE_LIMIT = 0.02;
const pct = (rate: number) => `${(rate * 100).toFixed(1)}%`;
const time = (iso: string) => `${iso.slice(0, 16).replace("T", " ")}Z`;

const DELIVERY_TONE: Record<WebhookStatus, string> = { processed: TONE.green, duplicate: TONE.amber, rejected: TONE.amber, invalid_signature: TONE.red };

const LIVE_PROVIDERS: [keyof HealthReport["integrations"], string][] = [
  ["exaConfigured", "Exa"],
  ["hunterConfigured", "Hunter"],
  ["zerobounceConfigured", "ZeroBounce"],
];

const INTEGRATIONS: [keyof HealthReport["integrations"], string][] = [
  ["llmConfigured", "LLM"],
  ["webhookSecretConfigured", "Webhook secret"],
  ["cronSecretConfigured", "Cron secret"],
  ["slackConfigured", "Slack"],
];

async function fetchHealth(): Promise<HealthReport | null> {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    return (await response.json()) as HealthReport;
  } catch {
    return null;
  }
}

export function OpsPanel({ view }: { view: ProductionView }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [health, setHealth] = useState(view.health);
  const [healthError, setHealthError] = useState(false);

  async function refresh() {
    const next = await fetchHealth();
    setHealthError(!next);
    if (next) setHealth(next);
  }

  useEffect(() => {
    let active = true;
    fetchHealth().then((next) => {
      if (!active) return;
      setHealthError(!next);
      if (next) setHealth(next);
    });
    return () => {
      active = false;
    };
  }, []);

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(toMessage(await runMondayDryRunAction()));
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setBusy(false);
    }
  }

  const m = view.current;
  const warn = m.bounceRate >= BOUNCE_LIMIT;
  const kpis: { label: string; value: string | number; tone?: string; hint?: string }[] = [
    { label: "Rows Kept", value: m.rowsKept, hint: "shortlisted this week" },
    { label: "Bounce Rate", value: pct(m.bounceRate), tone: warn ? "text-red-300" : "text-emerald-300", hint: `${m.hardBouncesCount} of ${m.sendsCount} sends${warn ? " · at or above 2%" : ""}` },
    { label: "Replies", value: m.repliesCount },
    { label: "Opt-Outs", value: m.optOutsCount },
    { label: "Meetings", value: m.meetingsCount },
  ];
  const last = view.lastRun;
  const stages: [string, number][] = last
    ? [["Suppressed", last.funnel.suppressed], ["Qualified", last.funnel.qualified], ["Deduped", last.funnel.deduped], ["Capped", last.funnel.capped], ["Queued", last.funnel.queued]]
    : [];

  return (
    <div className="grid gap-4">
      <div>
        <p className="mb-2 text-xs text-muted-foreground">Week of <span className="font-mono">{m.weekStart}</span> (UTC), live from the database</p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {kpis.map((k) => (
            <div key={k.label} className="rounded-lg border bg-card px-4 py-3">
              <p className="text-xs text-muted-foreground">{k.label}</p>
              <p className={cn("mt-1 text-2xl font-semibold tabular-nums tracking-tight", k.tone)}>{k.value}</p>
              {k.hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p>}
            </div>
          ))}
        </div>
      </div>

      <Panel
        title="Monday Run"
        action={
          <Button size="sm" disabled={busy} onClick={run}>
            <PlayIcon />
            {busy ? "Running…" : "Run Monday Loop (Dry-Run)"}
          </Button>
        }
      >
        <div className="grid gap-3 p-4">
          <p className="text-[11px] text-muted-foreground">
            Dry run makes no API calls. It re-qualifies accounts, queues deterministic drafts for approval and saves this week&apos;s metrics. Nothing is sent.
          </p>
          {last ? (
            <>
              <ol className="flex flex-wrap items-center gap-1.5" aria-label="Last run breakdown">
                {stages.map(([label, value], i) => (
                  <li key={label} className="flex items-center gap-1.5">
                    {i > 0 && <ArrowRightIcon className="size-3 text-muted-foreground" aria-hidden />}
                    <span className="rounded-md border bg-background/50 px-2.5 py-1.5 text-xs">
                      <span className="font-semibold tabular-nums">{value}</span> <span className="text-muted-foreground">{label}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="text-[11px] text-muted-foreground">
                Run #{last.runId} · <span className="font-mono">{time(last.at)}</span> · {last.dryRun ? "dry run" : "live"} · {last.funnel.total} accounts, {last.funnel.disqualified} disqualified, {last.funnel.held} held · draft cap {last.funnel.draftCap} · enrichment {last.enrichmentNote}
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">No Monday run yet.</p>
          )}
        </div>
        <StatusLine message={message} />
        <div className="border-t">
          {view.history.length === 0 ? (
            <EmptyState title="No weekly snapshots yet" hint="Each Monday run saves one row per ISO week." />
          ) : (
            <div className="overflow-x-auto">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Week</TableHead>
                    {["Kept", "Drafts", "Sends", "Bounce", "Replies", "Opt-outs", "Meetings", "Inbound"].map((h) => <TableHead key={h} className="text-right">{h}</TableHead>)}
                    <TableHead className="pr-4 text-right">Inbound ms</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {view.history.map((w) => (
                    <TableRow key={w.id} className="font-mono text-[11px]">
                      <TableCell className="pl-4">{w.weekStart}</TableCell>
                      <TableCell className="text-right">{w.rowsKept}</TableCell>
                      <TableCell className="text-right">{w.draftsQueued}</TableCell>
                      <TableCell className="text-right">{w.sendsCount}</TableCell>
                      <TableCell className={cn("text-right", w.bounceRate >= BOUNCE_LIMIT ? "text-red-300" : "text-emerald-300")}>{pct(w.bounceRate)}</TableCell>
                      <TableCell className="text-right">{w.repliesCount}</TableCell>
                      <TableCell className="text-right">{w.optOutsCount}</TableCell>
                      <TableCell className="text-right">{w.meetingsCount}</TableCell>
                      <TableCell className="text-right">{w.inboundCount}</TableCell>
                      <TableCell className="pr-4 text-right">{w.inboundMedianMs ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </Panel>

      <Panel
        title="Exa Monitors & Health"
        action={
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCwIcon />
            Refresh
          </Button>
        }
      >
        <div className="grid gap-3 p-4">
          <div className="flex flex-wrap gap-1.5" aria-label="Health status">
            <span className={cn(pill, health.db.reachable ? TONE.green : TONE.red)}>DB {health.db.reachable ? "reachable" : "unreachable"}</span>
            <span className={cn(pill, health.dbDialect === "postgres" ? TONE.sky : TONE.zinc)}>{health.dbDialect === "postgres" ? "Postgres (Supabase)" : "SQLite (Local)"}</span>
            <span className={cn(pill, health.hubspot ? TONE.sky : TONE.zinc)}>HubSpot {health.hubspot ? "set" : "not set"}</span>
            <span className={cn(pill, health.attio ? TONE.sky : TONE.zinc)}>Attio {health.attio ? "set" : "not set"}</span>
            <span className={cn(pill, health.brain.valid ? TONE.green : TONE.red)}>Brain files {health.brain.validFiles}/{health.brain.totalFiles}</span>
            <SendModeBadge live={health.liveSend} />
            {LIVE_PROVIDERS.map(([key, label]) => (
              <span key={key} className={cn(pill, health.integrations[key] ? TONE.sky : TONE.amber)}>
                {label} {health.integrations[key] ? "Live" : "Dry-run"}
              </span>
            ))}
            {INTEGRATIONS.map(([key, label]) => (
              <span key={key} className={cn(pill, health.integrations[key] ? TONE.sky : TONE.zinc)}>
                {label} {health.integrations[key] ? "set" : "not set"}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {healthError ? "Could not reach /api/health." : <>Checked <span className="font-mono">{time(health.checkedAt)}</span> via <span className="font-mono">/api/health</span>.</>}
            {" "}Webhook endpoint: <span className="font-mono">/api/webhooks/exa-monitor</span>
          </p>
        </div>
        <div className="border-t">
          {view.deliveries.length === 0 ? (
            <EmptyState title="No webhook deliveries yet" hint="Signed Exa Monitor deliveries appear here." />
          ) : (
            <div className="overflow-x-auto">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Delivery</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Items</TableHead>
                    <TableHead className="text-right">Created</TableHead>
                    <TableHead className="text-right">Rejected</TableHead>
                    <TableHead className="pr-4 text-right">Received</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {view.deliveries.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="max-w-64 truncate pl-4 font-mono text-[11px]" title={d.deliveryKey}>{d.deliveryKey}</TableCell>
                      <TableCell><span className={cn(pill, DELIVERY_TONE[d.status])}>{d.status}</span></TableCell>
                      <TableCell className="text-right font-mono text-[11px]">{d.itemsReceived}</TableCell>
                      <TableCell className="text-right font-mono text-[11px]">{d.signalsCreated}</TableCell>
                      <TableCell className="text-right font-mono text-[11px]">{d.signalsRejected}</TableCell>
                      <TableCell className="pr-4 text-right font-mono text-[11px] text-muted-foreground">{time(d.receivedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
