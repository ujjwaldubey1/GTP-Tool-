"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import { pill, StatusLine, TONE, type Message } from "@/components/approval-queue";
import { submitInbound } from "@/components/inbound-form";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { InboundStatus } from "@/lib/domain/constants";
import type { InboundRow, InboundView } from "@/lib/inbound/view";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<InboundStatus, string> = {
  received: TONE.sky,
  enriched: TONE.sky,
  routed: TONE.green,
  fallback_human: TONE.amber,
  duplicate: TONE.zinc,
};


function Brief({ lead }: { lead: InboundRow }) {
  return (
    <div className="grid gap-3 px-4 py-3">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">5-Line Brief</p>
      <dl className="grid gap-1.5 rounded-md border bg-background/50 p-3 text-xs sm:grid-cols-[5.5rem_minmax(0,1fr)]">
        {(lead.briefText ?? "").split("\n").map((line) => {
          const cut = line.indexOf(":");
          return (
            <Fragment key={line}>
              <dt className="font-medium text-muted-foreground">{line.slice(0, cut + 1)}</dt>
              <dd className="break-words whitespace-normal">{line.slice(cut + 2)}</dd>
            </Fragment>
          );
        })}
      </dl>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span>Received <span className="font-mono">{lead.receivedAt.slice(0, 19).replace("T", " ")}Z</span></span>
        <span>Enrichment: {lead.enrichmentStatus}</span>
        <span>Slack: {lead.notificationStatus ?? "pending"}{lead.notificationError ? ` (${lead.notificationError})` : ""}</span>
        {lead.fallbackReason && <span className="text-amber-300">Fallback: {lead.fallbackReason}</span>}
      </div>
    </div>
  );
}

export function InboundPanel({ view }: { view: InboundView }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const waitingSince = view.leads.find((lead) => lead.notificationStatus === null)?.receivedAt ?? null;

  useEffect(() => {
    if (!waitingSince) return;
    const timer = setInterval(() => {
      if (Date.now() - Date.parse(waitingSince) > 120_000) clearInterval(timer);
      else router.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [waitingSince, router]);

  async function simulate(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await submitInbound(email);
    setBusy(false);
    if (!result.ok) return setMessage({ ok: false, text: result.error });
    setMessage({ ok: true, text: result.status === "duplicate" ? `Already received in the last 5 minutes (lead #${result.id}).` : `Saved lead #${result.id}. Enriching in the background.` });
    setOpenId(result.id);
    setEmail("");
    router.refresh();
  }

  const m = view.metrics;
  const stats: [string, string | number][] = [
    ["Total Inbound", m.total],
    ["Median Enrichment Latency", m.medianLatencyMs === null ? "—" : `${m.medianLatencyMs} ms`],
    ["Human Fallbacks", m.fallbacks],
    ["Slack Briefs Logged", m.briefsLogged],
  ];

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border bg-card px-4 py-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
          </div>
        ))}
      </div>

      <Panel
        title="Simulate Inbound Email"
        action={
          <Link href="/inbound" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            Open /inbound <ExternalLinkIcon className="size-3" />
          </Link>
        }
      >
        <form onSubmit={simulate} className="flex flex-col gap-2 px-4 pt-3 sm:flex-row">
          <Input
            type="email"
            aria-label="Simulate inbound email"
            placeholder="cto@nova-vault.example"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-8 text-xs sm:max-w-sm"
          />
          <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving…" : "Simulate"}</Button>
        </form>
        <p className="px-4 py-3 text-[11px] text-muted-foreground">
          Enrichment: {view.liveEnrichment ? "live Exa (capped daily; .example domains use fictional fixtures)" : "dry run with fictional .example fixtures"}.
          {" "}Slack: {view.liveSlack ? "live webhook" : "dry run"}.
        </p>
        <StatusLine message={message} />
      </Panel>

      <Panel title={`Inbound leads${view.leads.length ? ` (${view.leads.length})` : ""}`}>
        {view.leads.length === 0 ? (
          <EmptyState title="No inbound leads yet" hint="Submit the /inbound form or simulate an email above." />
        ) : (
          <div className="overflow-x-auto">
            <Table className="text-xs">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Lead</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Latency</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead className="pr-4 text-right">Slack</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.leads.map((lead) => {
                  const open = openId === lead.id && lead.briefText !== null;
                  return (
                    <Fragment key={lead.id}>
                      <TableRow>
                        <TableCell className="pl-4">
                          <button
                            type="button"
                            aria-expanded={open}
                            disabled={lead.briefText === null}
                            onClick={() => setOpenId(open ? null : lead.id)}
                            className="inline-flex items-center gap-1.5 font-mono text-[11px] hover:underline disabled:no-underline"
                          >
                            <ChevronRightIcon className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
                            {lead.email}
                          </button>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            <span className={cn(pill, STATUS_TONE[lead.status])}>{lead.status}</span>
                            {lead.fallbackReason && <span className={cn(pill, TONE.amber)} title={lead.fallbackReason}>fallback</span>}
                            {lead.suppressionFlag && <span className={cn(pill, TONE.red)}>suppressed</span>}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-[11px] text-muted-foreground">
                          {lead.enrichmentDurationMs === null ? "—" : `${lead.enrichmentDurationMs} ms`}
                        </TableCell>
                        <TableCell className="font-mono text-[11px]">{lead.routeBucket ?? "—"}</TableCell>
                        <TableCell>{lead.assignedOwner ?? "—"}</TableCell>
                        <TableCell className="pr-4 text-right">
                          <span className={cn(pill, lead.notificationStatus === "failed" ? TONE.red : lead.notificationStatus === "sent" ? TONE.green : TONE.zinc)}>
                            {lead.notificationStatus ?? "pending"}
                          </span>
                        </TableCell>
                      </TableRow>
                      {open && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={6} className="p-0 whitespace-normal">
                            <Brief lead={lead} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}
