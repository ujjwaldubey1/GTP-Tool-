"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(mode === "signup" ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "signup" ? { name, email, password } : { email, password }),
      });
      const body = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) {
        setError(body.error || (mode === "login" ? "Invalid email or password" : "Could not create account"));
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={(event) => void onSubmit(event)} className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        <p className="text-xs text-muted-foreground">GTM Agent</p>
        <h1 className="mt-1 text-lg font-semibold tracking-tight">{mode === "signup" ? "Create account" : "Sign in"}</h1>
        <div className="mt-5 grid gap-3">
          {mode === "signup" && (
            <div className="grid gap-1.5">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={8} />
          </div>
          {error && <p className="text-xs text-red-300">{error}</p>}
          <Button type="submit" disabled={busy} className="mt-1">
            {busy ? "Working…" : mode === "signup" ? "Sign up" : "Sign in"}
          </Button>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          {mode === "signup" ? (
            <>
              Already have an account? <Link href="/login" className="text-foreground underline-offset-2 hover:underline">Sign in</Link>
            </>
          ) : (
            <>
              Need an account? <Link href="/signup" className="text-foreground underline-offset-2 hover:underline">Sign up</Link>
            </>
          )}
        </p>
      </form>
    </main>
  );
}
