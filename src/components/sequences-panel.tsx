"use client";

import { useState } from "react";
import {
  cancelSequenceAction,
  pauseSequenceAction,
  processSendQueueAction,
  resumeSequenceAction,
  saveSendSettingsAction,
} from "@/app/actions";
import { pill, SendModeBadge, StatusLine, TONE, type Message } from "@/components/approval-queue";
import { EmptyState, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SequencesView } from "@/lib/outbound/sequences-view";
import { cn } from "@/lib/utils";

const STEP_TONE: Record<string, string> = {
  scheduled: TONE.sky,
  sent: TONE.green,
  dry_run_logged: TONE.amber,
  failed: TONE.red,
  canceled_on_reply: TONE.zinc,
  canceled_on_bounce: TONE.zinc,
  canceled_on_suppression: TONE.zinc,
  canceled_manual: TONE.zinc,
};

export function SequencesPanel({ view }: { view: SequencesView }) {
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(view.settings);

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
      <Panel title="Sequences & Send Queue" action={<SendModeBadge live={view.liveSend} />}>
        <div className="flex flex-wrap items-center gap-2 p-4">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run("Queue", () => processSendQueueAction())}
          >
            Process Due Queue (Dry-Run)
          </Button>
          <p className="text-[11px] text-muted-foreground">
            Auto-send stays off until this workspace opts in. ENABLE_LIVE_SEND remains false by default.
          </p>
        </div>
        <StatusLine message={message} />
      </Panel>

      <Panel title="Send Window & Auto-Send">
        <form
          className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run("Settings", () => saveSendSettingsAction(settings));
          }}
        >
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={settings.autoSendEnabled}
              onChange={(e) => setSettings({ ...settings, autoSendEnabled: e.target.checked })}
            />
            Auto-send enabled
          </label>
          <div className="grid gap-1">
            <Label className="text-xs">Timezone</Label>
            <Input value={settings.timezone} onChange={(e) => setSettings({ ...settings, timezone: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs">Start hour</Label>
            <Input
              type="number"
              min={0}
              max={23}
              value={settings.sendWindowStartHour}
              onChange={(e) => setSettings({ ...settings, sendWindowStartHour: Number(e.target.value) })}
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs">End hour</Label>
            <Input
              type="number"
              min={1}
              max={24}
              value={settings.sendWindowEndHour}
              onChange={(e) => setSettings({ ...settings, sendWindowEndHour: Number(e.target.value) })}
            />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={settings.weekdaysOnly}
              onChange={(e) => setSettings({ ...settings, weekdaysOnly: e.target.checked })}
            />
            Weekdays only
          </label>
          <div className="grid gap-1">
            <Label className="text-xs">Min gap (seconds)</Label>
            <Input
              type="number"
              min={0}
              value={settings.minGapSeconds}
              onChange={(e) => setSettings({ ...settings, minGapSeconds: Number(e.target.value) })}
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs">Max sends / day</Label>
            <Input
              type="number"
              min={1}
              max={100}
              value={settings.maxSendsPerDay}
              onChange={(e) => setSettings({ ...settings, maxSendsPerDay: Number(e.target.value) })}
            />
          </div>
          <div className="flex items-end">
            <Button size="sm" type="submit" disabled={busy}>
              Save send settings
            </Button>
          </div>
        </form>
      </Panel>

      {view.sequences.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState title="No sequences yet" hint="Approve a draft with follow-ups to enroll a 1–3 touch sequence." />
        </div>
      ) : (
        view.sequences.map((sequence) => (
          <Panel
            key={sequence.id}
            title={`${sequence.contact} · ${sequence.company}`}
            action={<span className={cn(pill, sequence.status === "active" ? TONE.green : TONE.zinc)}>{sequence.status}</span>}
          >
            <div className="grid gap-2 p-4">
              <p className="text-[11px] text-muted-foreground">
                {sequence.email} · approved by {sequence.approverName}
              </p>
              <ul className="divide-y rounded-md border">
                {sequence.steps.map((step) => (
                  <li key={step.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div>
                      <p className="font-medium">
                        Touch {step.stepNumber} · Day +{step.delayDays}
                      </p>
                      <p className="text-muted-foreground">{step.subject}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-muted-foreground">{step.scheduledFor.slice(0, 16).replace("T", " ")}Z</span>
                      <span className={cn(pill, STEP_TONE[step.status] ?? TONE.zinc)}>{step.status}</span>
                    </div>
                  </li>
                ))}
              </ul>
              {(sequence.status === "active" || sequence.status === "paused") && (
                <div className="flex flex-wrap gap-2">
                  {sequence.status === "active" ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => run("Pause", () => pauseSequenceAction(sequence.id))}>
                      Pause
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => run("Resume", () => resumeSequenceAction(sequence.id))}>
                      Resume
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => run("Cancel", () => cancelSequenceAction(sequence.id))}>
                    Cancel
                  </Button>
                </div>
              )}
            </div>
          </Panel>
        ))
      )}
    </div>
  );
}
