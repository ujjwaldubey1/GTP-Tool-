"use client";

import { useState } from "react";
import { changeWorkspacePlanAction, clearWorkspaceSecretAction, purgeExpiredCacheAction, saveWorkspaceSecretAction } from "@/app/actions";
import { pill, TONE } from "@/components/approval-queue";
import { Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SettingsView } from "@/lib/costs/view";
import { cn } from "@/lib/utils";

const SOURCE_LABEL = { byok: "BYOK", env: "Env", none: "Not set" } as const;
const SOURCE_TONE = { byok: TONE.green, env: TONE.sky, none: TONE.zinc } as const;

function money(value: number): string {
  return `$${value.toFixed(4)}`;
}

export function SettingsPanel({ view }: { view: SettingsView }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function save(keyName: string) {
    const value = drafts[keyName]?.trim() ?? "";
    if (!value) return;
    setBusy(keyName);
    setMessage(null);
    const result = await saveWorkspaceSecretAction(keyName, value);
    setBusy(null);
    setDrafts((current) => ({ ...current, [keyName]: "" }));
    setMessage(result.ok ? `${keyName} saved.` : result.error);
  }

  async function clear(keyName: string) {
    setBusy(keyName);
    setMessage(null);
    const result = await clearWorkspaceSecretAction(keyName);
    setBusy(null);
    setMessage(result.ok ? `${keyName} cleared.` : result.error);
  }

  async function purge() {
    setBusy("purge");
    setMessage(null);
    const result = await purgeExpiredCacheAction();
    setBusy(null);
    setMessage(result.ok ? `Purged ${result.purged} expired cache rows.` : result.error);
  }

  const kpis = [
    { label: "Estimated Spend", value: money(view.costs.estimatedCostUsd) },
    { label: "Saved via Cache & Pre-Filter", value: money(view.costs.savedCostUsd) },
    { label: "Cache Hit Rate", value: `${(view.costs.cacheHitRate * 100).toFixed(1)}%` },
    { label: "Avg Cost / Valid Lead", value: money(view.costs.avgCostPerValidLead) },
  ];

  return (
    <div className="grid gap-4">
      {!view.encryptionConfigured && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          APP_ENCRYPTION_KEY is not set. BYOK keys cannot be stored until a 32-byte key is added to .env.local.
        </div>
      )}
      {message && <p className="text-xs text-muted-foreground">{message}</p>}

      <Panel title="Plan & Usage">
        <div className="grid gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">{view.billing.plan.planTier}</p>
              <p className="text-xs text-muted-foreground">
                {view.billing.plan.status} · {view.billing.provider === "stripe" ? "Stripe ready" : "Dry-run billing"} · live send {view.billing.plan.allowLiveSend ? "allowed" : "off"}
              </p>
            </div>
            <div className="flex gap-1.5">
              {(["free", "byok_pro", "managed_growth"] as const).map((tier) => (
                <Button
                  key={tier}
                  variant={view.billing.plan.planTier === tier ? "default" : "outline"}
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={busy !== null}
                  onClick={() => {
                    setBusy(tier);
                    setMessage(null);
                    void changeWorkspacePlanAction(tier).then((result) => {
                      setBusy(null);
                      setMessage(result.ok ? result.message : result.error);
                    });
                  }}
                >
                  {tier}
                </Button>
              ))}
            </div>
          </div>
          {(
            [
              ["Enrichments", view.billing.enrichments],
              ["Drafts", view.billing.drafts],
              ["Sends", view.billing.sends],
            ] as const
          ).map(([label, row]) => (
            <div key={label}>
              <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                <span>{label}</span>
                <span className="font-mono">
                  {row.used}/{row.limit}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary" style={{ width: `${row.limit === 0 ? 0 : Math.min(100, (row.used / row.limit) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((card) => (
          <div key={card.label} className="rounded-lg border bg-card px-4 py-3">
            <p className="text-[11px] text-muted-foreground">{card.label}</p>
            <p className="mt-1 font-mono text-lg">{card.value}</p>
          </div>
        ))}
      </div>

      <Panel title="BYOK API Keys">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Key</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Masked</TableHead>
              <TableHead>Rotate</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.keys.map((row) => (
              <TableRow key={row.keyName}>
                <TableCell className="font-mono text-xs">{row.keyName}</TableCell>
                <TableCell>
                  <span className={cn(pill, SOURCE_TONE[row.source])}>{SOURCE_LABEL[row.source]}</span>
                </TableCell>
                <TableCell className="font-mono text-xs">{row.last4 ? `••••${row.last4}` : "—"}</TableCell>
                <TableCell>
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void save(row.keyName);
                    }}
                  >
                    <Input
                      type="password"
                      autoComplete="off"
                      placeholder={row.configured ? "Rotate key" : "Paste key"}
                      value={drafts[row.keyName] ?? ""}
                      onChange={(event) => setDrafts((current) => ({ ...current, [row.keyName]: event.target.value }))}
                      disabled={!view.encryptionConfigured || busy === row.keyName}
                      aria-label={`${row.keyName} value`}
                    />
                    <Button type="submit" size="sm" disabled={!view.encryptionConfigured || busy === row.keyName}>
                      Save
                    </Button>
                  </form>
                </TableCell>
                <TableCell>
                  <Button type="button" size="sm" variant="outline" disabled={row.source !== "byok" || busy === row.keyName} onClick={() => void clear(row.keyName)}>
                    Clear
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>

      <Panel
        title="Spend by provider"
        action={
          <Button type="button" size="sm" variant="outline" onClick={() => void purge()} disabled={busy === "purge"}>
            Purge Expired Cache
          </Button>
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Provider</TableHead>
              <TableHead>Spend</TableHead>
              <TableHead>Saved</TableHead>
              <TableHead>Paid</TableHead>
              <TableHead>Cache hits</TableHead>
              <TableHead>Pre-filter</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.costs.byProvider.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-xs text-muted-foreground">
                  No API usage logged yet. Fresh cache rows: {view.cache.fresh}.
                </TableCell>
              </TableRow>
            ) : (
              view.costs.byProvider.map((row) => (
                <TableRow key={row.provider}>
                  <TableCell className="font-mono text-xs">{row.provider}</TableCell>
                  <TableCell className="font-mono text-xs">{money(row.estimatedCostUsd)}</TableCell>
                  <TableCell className="font-mono text-xs">{money(row.savedCostUsd)}</TableCell>
                  <TableCell>{row.paidCalls}</TableCell>
                  <TableCell>{row.cacheHits}</TableCell>
                  <TableCell>{row.prefilterSaved}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Panel>
    </div>
  );
}
