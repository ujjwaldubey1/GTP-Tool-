"use client";

import { useState, useTransition } from "react";
import { addSuppressionAction, type SuppressionActionResult } from "@/app/actions";
import { EmptyState, OutcomeBadge, Panel } from "@/components/outcome-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Suppression } from "@/lib/db";
import { SUPPRESSION_TYPES, type SuppressionType } from "@/lib/domain/constants";

export function SuppressionPanel({ entries, operator }: { entries: Suppression[]; operator: string }) {
  const [type, setType] = useState<SuppressionType>("domain");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [addedBy, setAddedBy] = useState(operator);
  const [result, setResult] = useState<SuppressionActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        const next = await addSuppressionAction({ type, value, reason, addedBy });
        setResult(next);
        if (next.outcome === "created") {
          setValue("");
          setReason("");
        }
      } catch {
        setResult({ outcome: "failed", reason: "Request failed. Check that the local server is running." });
      }
    });
  }

  return (
    <Panel title="Suppression list" action={<span className="text-xs text-muted-foreground">{entries.length}</span>}>
      <form onSubmit={submit} className="grid gap-3 border-b p-4">
        <div className="grid grid-cols-[7rem_1fr] gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="sup-type" className="text-xs">Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as SuppressionType)}>
              <SelectTrigger id="sup-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPPRESSION_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sup-value" className="text-xs">{type === "domain" ? "Domain" : "Email"}</Label>
            <Input
              id="sup-value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={type === "domain" ? "company.example" : "person@company.example"}
              required
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="sup-reason" className="text-xs">Reason</Label>
            <Input id="sup-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="customer, competitor, opt-out" required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sup-by" className="text-xs">Added by</Label>
            <Input id="sup-by" value={addedBy} onChange={(e) => setAddedBy(e.target.value)} placeholder="Your name" required />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" variant="secondary" disabled={pending}>
            {pending ? "Saving…" : "Add to suppression"}
          </Button>
          {result && (
            <span role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <OutcomeBadge outcome={result.outcome} />
              <span className="truncate">{result.reason}</span>
            </span>
          )}
        </div>
      </form>
      {entries.length === 0 ? (
        <EmptyState title="Suppression list is empty" hint="Customers, competitors and opt-outs added here are blocked before any processing." />
      ) : (
        <ul className="max-h-56 divide-y overflow-y-auto">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 px-4 py-2 text-xs">
              <span className="min-w-0">
                <span className="block truncate font-mono">{entry.value}</span>
                <span className="block truncate text-muted-foreground">{entry.reason}</span>
              </span>
              <span className="shrink-0 text-right text-muted-foreground">
                {entry.type} · {entry.addedBy}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
