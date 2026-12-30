"use client";

import { useState } from "react";
import { ArrowRightIcon, FilterIcon } from "lucide-react";
import { runQualificationAction } from "@/app/actions";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Account } from "@/lib/db";
import type { QualificationStatus } from "@/lib/domain/constants";
import { cn } from "@/lib/utils";

const TONES: Record<QualificationStatus, string> = {
  shortlisted: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20",
  hold: "bg-amber-500/10 text-amber-300 ring-amber-500/20",
  disqualified: "bg-red-500/15 text-red-300 ring-red-500/30",
  suppressed: "bg-violet-500/10 text-violet-300 ring-violet-500/20",
};

const STAGES: { key: QualificationStatus; label: string; tone: string }[] = [
  { key: "suppressed", label: "Suppressed", tone: "text-violet-300" },
  { key: "disqualified", label: "Disqualified", tone: "text-red-300" },
  { key: "hold", label: "Hold", tone: "text-amber-300" },
  { key: "shortlisted", label: "Shortlisted", tone: "text-emerald-300" },
];

export function QualificationBadge({ account, onOpen }: { account: Account; onOpen: (id: number) => void }) {
  if (!account.qualificationStatus) return <span className="text-[11px] text-muted-foreground">not run</span>;
  return (
    <button
      type="button"
      onClick={() => onOpen(account.id)}
      title={(account.qualificationReasons ?? []).join("\n")}
      aria-label={`${account.name}: ${account.qualificationStatus}. Show reasons`}
      className={cn("inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset hover:brightness-125", TONES[account.qualificationStatus])}
    >
      {account.qualificationStatus}
      {account.qualificationScore !== null && <span className="font-mono tabular-nums">{account.qualificationScore}</span>}
    </button>
  );
}

export function QualificationDrawer({ account, onClose }: { account: Account | undefined; onClose: () => void }) {
  return (
    <Dialog open={!!account} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-0 right-0 left-auto flex h-dvh max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-xl">
        {account && (
          <>
            <div className="border-b px-5 py-4 pr-12">
              <DialogTitle>{account.name}</DialogTitle>
              <DialogDescription className="mt-1 text-xs">
                {account.domain} · {account.qualificationStatus}
                {account.qualificationScore !== null ? ` · score ${account.qualificationScore}` : ""}
              </DialogDescription>
            </div>
            <div className="grid flex-1 content-start gap-3 overflow-y-auto p-5">
              <p className="text-xs font-medium text-muted-foreground">Qualification reasons</p>
              <ol className="grid gap-2">
                {(account.qualificationReasons ?? []).map((r, i) => (
                  <li key={i} className="rounded-md border bg-card px-3 py-2 text-xs break-words">{r}</li>
                ))}
              </ol>
              {account.qualifiedAt && <p className="font-mono text-[11px] text-muted-foreground">Checked {account.qualifiedAt.slice(0, 19).replace("T", " ")}Z</p>}
              {account.qualificationStatus !== "shortlisted" && <p className="text-xs text-muted-foreground">Contact enrichment is blocked for this account.</p>}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function QualificationPanel({ accounts, minScore, onOpen }: { accounts: Account[]; minScore: number | null; onOpen: (id: number) => void }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<QualificationStatus | null>(null);

  const count = (s: QualificationStatus) => accounts.filter((a) => a.qualificationStatus === s).length;
  const unrun = accounts.filter((a) => !a.qualificationStatus).length;
  const rows = accounts
    .filter((a) => !filter || a.qualificationStatus === filter)
    .sort((a, b) => (b.qualificationScore ?? -1) - (a.qualificationScore ?? -1) || a.id - b.id);

  async function run() {
    if (pending) return;
    setPending(true);
    setMessage(null);
    try {
      const result = await runQualificationAction();
      setMessage(
        result.ok
          ? { ok: true, text: `Qualified ${result.funnel.total} accounts. ${result.suppressionAdded} suppression entries synced.` }
          : { ok: false, text: result.error },
      );
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setPending(false);
    }
  }

  const stage = (label: string, n: number, tone: string, value: QualificationStatus | null) => (
    <button
      type="button"
      onClick={() => setFilter(filter === value ? null : value)}
      aria-pressed={filter === value}
      className={cn("w-full rounded-md border px-3 py-2 text-left hover:bg-muted", filter === value && value && "border-primary bg-primary/10")}
    >
      <span className="block text-[11px] text-muted-foreground">{label}</span>
      <span className={cn("text-xl font-semibold tabular-nums", tone)}>{n}</span>
    </button>
  );

  return (
    <div className="grid gap-4">
      <Panel
        title="Qualification funnel"
        action={
          <Button size="sm" disabled={pending || accounts.length === 0} onClick={run}>
            <FilterIcon />
            {pending ? "Running…" : "Run Qualification"}
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-5">
          {stage("Total", accounts.length, "", null)}
          {STAGES.map((s) => (
            <div key={s.key} className="flex items-center gap-2">
              <ArrowRightIcon className="hidden size-3.5 shrink-0 text-muted-foreground sm:block" aria-hidden />
              {stage(s.label, count(s.key), s.tone, s.key)}
            </div>
          ))}
        </div>
        <p className="px-4 pb-3 text-[11px] text-muted-foreground">
          {minScore === null ? "Brain files need fixing before qualification can run." : `Shortlist threshold: ${minScore} (icp.md).`}
          {unrun > 0 ? ` ${unrun} not yet qualified.` : ""}
        </p>
        {message && <p role="status" className={cn("border-t px-4 py-2 text-xs", message.ok ? "text-emerald-300" : "text-red-300")}>{message.text}</p>}
      </Panel>

      <Panel title={`Decisions (${rows.length})`}>
        {rows.length === 0 ? (
          <EmptyState title="No accounts" hint={accounts.length ? "No accounts in this stage." : "Add accounts before running qualification."} />
        ) : (
          <div className="max-h-[36rem] overflow-auto">
            <Table className="text-xs">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Account</TableHead>
                  <TableHead>Segment</TableHead>
                  <TableHead>Decision</TableHead>
                  <TableHead className="pr-4">Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="pl-4">
                      <div className="font-medium">{a.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{a.domain}</div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{a.segment ?? "—"}</TableCell>
                    <TableCell><QualificationBadge account={a} onOpen={onOpen} /></TableCell>
                    <TableCell className="max-w-md truncate pr-4 text-muted-foreground" title={a.qualificationReasons?.[0]}>{a.qualificationReasons?.[0] ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}
