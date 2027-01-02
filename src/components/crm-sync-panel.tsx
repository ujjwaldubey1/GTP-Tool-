"use client";

import { useState } from "react";
import { pullCrmAction, pushCrmAction } from "@/app/actions";
import { pill, StatusLine, TONE, toMessage, type Message } from "@/components/approval-queue";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CrmSyncView } from "@/lib/crm/view";
import { cn } from "@/lib/utils";

const STATUS_TONE = { synced: TONE.green, dry_run: TONE.amber, error: TONE.red } as const;

export function CrmSyncPanel({ view }: { view: CrmSyncView }) {
  const [busy, setBusy] = useState<"push" | "pull" | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function run(kind: "push" | "pull") {
    setBusy(kind);
    setMessage(null);
    try {
      setMessage(toMessage(kind === "push" ? await pushCrmAction() : await pullCrmAction()));
    } catch {
      setMessage({ ok: false, text: "Request failed. Check that the local server is running." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel
      title="CRM Sync"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn(pill, view.provider === "dry_run" ? TONE.amber : TONE.sky)}>{view.providerLabel}</span>
          <Button size="sm" disabled={busy !== null} onClick={() => run("push")}>
            {busy === "push" ? "Pushing…" : "Push to CRM"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run("pull")}>
            {busy === "pull" ? "Pulling…" : "Pull Deal Stages"}
          </Button>
        </div>
      }
    >
      <p className="px-4 py-3 text-[11px] text-muted-foreground">
        Synced accounts {view.syncedAccounts} · contacts {view.syncedContacts}. Suppression is checked first. Only valid emails with approved or sent outreach are pushed.
      </p>
      <StatusLine message={message} />
      <div className="border-t">
        {view.links.length === 0 ? (
          <EmptyState title="No CRM mappings yet" hint="Push to CRM writes idempotent remote IDs here." />
        ) : (
          <div className="overflow-x-auto">
            <Table className="text-xs">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Type</TableHead>
                  <TableHead>Local</TableHead>
                  <TableHead>Remote ID</TableHead>
                  <TableHead>Stage</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4">Synced</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.links.map((link) => (
                  <TableRow key={link.id} className="font-mono text-[11px]">
                    <TableCell className="pl-4">{link.entityType}</TableCell>
                    <TableCell>{link.localId}</TableCell>
                    <TableCell className="max-w-48 truncate" title={link.remoteId}>{link.remoteId}</TableCell>
                    <TableCell>{link.remoteStage ?? "—"}</TableCell>
                    <TableCell><span className={cn(pill, STATUS_TONE[link.status])}>{link.status}</span></TableCell>
                    <TableCell className="pr-4 text-muted-foreground">{link.lastSyncedAt.slice(0, 16).replace("T", " ")}Z</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </Panel>
  );
}
