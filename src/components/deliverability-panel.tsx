"use client";

import { useState } from "react";
import {
  checkDnsHealthAction,
  createSenderInboxAction,
  pauseSenderInboxAction,
  resumeSenderInboxAction,
} from "@/app/actions";
import { pill, StatusLine, TONE, type Message } from "@/components/approval-queue";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DeliverabilityView } from "@/lib/deliverability/view";
import { cn } from "@/lib/utils";

const HEALTH_TONE: Record<string, string> = {
  healthy: TONE.green,
  pass: TONE.green,
  warning: TONE.amber,
  warn: TONE.amber,
  critical: TONE.red,
};

export function DeliverabilityPanel({ view }: { view: DeliverabilityView }) {
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [providerKind, setProviderKind] = useState<"resend" | "smtp" | "dry_run">("dry_run");
  const [domain, setDomain] = useState("");
  const [selector, setSelector] = useState("");
  const [operatorName, setOperatorName] = useState("");
  const [reason, setReason] = useState("");
  const breakerOn = view.workspacePaused || view.pausedInboxes.length > 0;

  async function run(label: string, fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await fn();
      setMessage(result.ok ? { ok: true, text: result.message } : { ok: false, text: result.error });
    } catch {
      setMessage({ ok: false, text: `${label} failed. Check that the local server is running.` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {breakerOn && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4">
          <p className="text-sm font-medium text-red-300">Bounce circuit breaker is on</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Workspace bounce rate {(view.workspaceBounceRate * 100).toFixed(1)}% ({view.workspaceBounces}/{view.workspaceSends}). Sending stays paused until a named operator resumes it.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Input placeholder="Operator name" value={operatorName} onChange={(e) => setOperatorName(e.target.value)} />
            <Input placeholder="Resume reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {view.pausedInboxes.map((inbox) => (
              <Button
                key={inbox.id}
                size="sm"
                disabled={busy}
                onClick={() => run("Resume inbox", () => resumeSenderInboxAction(inbox.id, { operatorName, reason }))}
              >
                Resume {inbox.email}
              </Button>
            ))}
          </div>
        </div>
      )}

      <Panel title="Sender Inboxes">
        <form
          className="grid gap-3 p-4 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run("Add inbox", () => createSenderInboxAction({ email, displayName, providerKind, status: "warming" }));
          }}
        >
          <div className="grid gap-1">
            <Label className="text-xs">Email</Label>
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="sender@company.example" />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs">Display name</Label>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Ujjwal" />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs">Provider</Label>
            <select
              className="h-9 rounded-md border bg-background px-2 text-xs"
              value={providerKind}
              onChange={(e) => setProviderKind(e.target.value as "resend" | "smtp" | "dry_run")}
            >
              <option value="dry_run">dry_run</option>
              <option value="resend">resend</option>
              <option value="smtp">smtp</option>
            </select>
          </div>
          <div className="flex items-end">
            <Button size="sm" type="submit" disabled={busy}>
              + Add Sender Inbox
            </Button>
          </div>
        </form>
        <StatusLine message={message} />
        {view.inboxes.length === 0 ? (
          <EmptyState title="No sender inboxes" hint="With zero inboxes, sending uses the Step 6/12 default sender." />
        ) : (
          <ul className="divide-y">
            {view.inboxes.map((inbox) => (
              <li key={inbox.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <div>
                  <p className="font-medium">{inbox.email}</p>
                  <p className="text-muted-foreground">
                    {inbox.displayName} · {inbox.providerKind} · {inbox.warmupLabel} · {inbox.sendsToday} today · bounce {(inbox.bounceRate * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={cn(pill, inbox.status.startsWith("paused") ? TONE.red : inbox.status === "warming" ? TONE.amber : TONE.green)}>{inbox.status}</span>
                  {inbox.status === "active" || inbox.status === "warming" ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => run("Pause inbox", () => pauseSenderInboxAction(inbox.id))}>
                      Pause
                    </Button>
                  ) : inbox.status === "paused_manual" ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => run("Resume inbox", () => resumeSenderInboxAction(inbox.id, { operatorName: operatorName || "Ujjwal Dubey", reason: reason || "Manual resume" }))}>
                      Resume
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Domain Health (SPF / DKIM / DMARC)">
        <form
          className="grid gap-3 p-4 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run("DNS check", () => checkDnsHealthAction(domain, selector));
          }}
        >
          <div className="grid gap-1">
            <Label className="text-xs">Sending domain</Label>
            <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="sender.example" />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs">Optional DKIM selector</Label>
            <Input value={selector} onChange={(e) => setSelector(e.target.value)} placeholder="resend" />
          </div>
          <div className="flex items-end">
            <Button size="sm" type="submit" disabled={busy}>
              Check DNS Health
            </Button>
          </div>
        </form>
        {view.latestChecks.length === 0 ? (
          <EmptyState title="No DNS checks yet" hint="Run a check to store SPF, DKIM and DMARC status." />
        ) : (
          <ul className="divide-y">
            {view.latestChecks.map((check) => (
              <li key={check.id} className="grid gap-2 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{check.domain}</span>
                  <span className={cn(pill, HEALTH_TONE[check.overallStatus])}>{check.overallStatus}</span>
                  <span className="text-muted-foreground">score {check.score}</span>
                  <span className={cn(pill, HEALTH_TONE[check.spfStatus])}>SPF {check.spfStatus}</span>
                  <span className={cn(pill, HEALTH_TONE[check.dkimStatus])}>DKIM {check.dkimStatus}</span>
                  <span className={cn(pill, HEALTH_TONE[check.dmarcStatus])}>DMARC {check.dmarcStatus}</span>
                </div>
                {check.recommendationsJson.length > 0 && (
                  <ul className="list-disc pl-4 text-muted-foreground">
                    {check.recommendationsJson.map((tip) => (
                      <li key={tip}>{tip}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
