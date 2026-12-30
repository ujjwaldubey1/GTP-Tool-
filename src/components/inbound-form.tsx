"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeftIcon, CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type InboundResponse = { ok: true; id: number; status: string; message: string } | { ok: false; error: string };

export async function submitInbound(email: string): Promise<InboundResponse> {
  try {
    const response = await fetch("/api/inbound", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const body = (await response.json()) as InboundResponse;
    return body.ok ? body : { ok: false, error: body.error || "Something went wrong. Please try again." };
  } catch {
    return { ok: false, error: "Could not reach the server. Please try again." };
  }
}

export function InboundForm({ productName = "GTM Agent", tagline }: { productName?: string; tagline?: string | null }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await submitInbound(email);
    setBusy(false);
    if (result.ok) setDone(email.trim().toLowerCase());
    else setError(result.error);
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-5 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center gap-2.5">
          <span aria-hidden className="size-2.5 rounded-sm bg-primary" />
          <span className="text-sm font-semibold tracking-tight">{productName}</span>
          {tagline ? <span className="text-xs text-muted-foreground">{tagline}</span> : null}
        </div>

        {done ? (
          <div role="status" className="rounded-xl border bg-card p-6">
            <span className="mb-4 flex size-8 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-500/20">
              <CheckIcon className="size-4" />
            </span>
            <h1 className="text-lg font-semibold tracking-tight">Request received</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              A member of the {productName} team will review your request and follow up at <span className="font-mono text-foreground break-all">{done}</span>.
            </p>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-semibold tracking-tight text-balance">{productName} — Request a brief</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Leave your work email. We&apos;ll look at your public footprint and follow up with where {productName} would help.
            </p>
            <form onSubmit={submit} className="mt-6 flex flex-col gap-2 sm:flex-row">
              <Input
                type="email"
                name="email"
                aria-label="Work email"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "inbound-error" : undefined}
                placeholder="you@company.com"
                autoComplete="email"
                autoFocus
                required
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-10 flex-1"
              />
              <Button type="submit" disabled={busy} className="h-10 px-4">
                {busy ? "Sending…" : "Request brief"}
              </Button>
            </form>
            {error && (
              <p id="inbound-error" role="alert" className="mt-2 text-xs text-red-300">
                {error}
              </p>
            )}
          </>
        )}

        <Link href="/?tab=inbound" className="mt-10 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-3" />
          Back to dashboard
        </Link>
      </div>
    </main>
  );
}
