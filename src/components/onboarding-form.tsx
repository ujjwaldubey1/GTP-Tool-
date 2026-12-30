"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createWorkspaceAction, prefillWorkspaceAction } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function OnboardingForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefillNote, setPrefillNote] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [productName, setProductName] = useState("");
  const [productUrl, setProductUrl] = useState("");
  const [tagline, setTagline] = useState("");
  const [icp, setIcp] = useState("");
  const [alternatives, setAlternatives] = useState("");
  const [proofClaim, setProofClaim] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [doNotPitch, setDoNotPitch] = useState("");
  const [suppress, setSuppress] = useState("");

  async function prefill() {
    setPrefillNote(null);
    setError(null);
    const result = await prefillWorkspaceAction(productUrl);
    if (!result.ok) {
      setPrefillNote(result.error);
      return;
    }
    if (!tagline) setTagline(result.tagline);
    setPrefillNote(`Review before saving. Source: ${result.sourceUrl}. ${result.description}`);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await createWorkspaceAction({
      slug: slug || slugify(name),
      name,
      productName,
      productUrl,
      tagline,
      icpSegments: icp,
      alternatives,
      proofs: proofClaim || proofUrl ? [{ claim: proofClaim, url: proofUrl }] : [],
      doNotPitch,
      suppressionDomains: suppress,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="mx-auto grid w-full max-w-xl gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Product onboarding</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Create a workspace for any B2B product. Brain files record competitive alternatives and only verified live proof.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Workspace name" value={name} onChange={(v) => { setName(v); if (!slug) setSlug(slugify(v)); }} required />
        <Field label="Slug" value={slug} onChange={setSlug} required />
        <Field label="Product name" value={productName} onChange={setProductName} required />
        <Field label="Website URL" value={productUrl} onChange={setProductUrl} required placeholder="https://" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void prefill()}>
          Prefill from URL (Exa)
        </Button>
        {prefillNote && <p className="text-xs text-muted-foreground">{prefillNote}</p>}
      </div>
      <Area label="Tagline / one-line value prop" value={tagline} onChange={setTagline} required />
      <Area label="Target ICP segments" value={icp} onChange={setIcp} placeholder="One per line or comma-separated" />
      <Area label="Competitive alternatives" value={alternatives} onChange={setAlternatives} placeholder="What the buyer would otherwise choose" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Verified proof claim (optional)" value={proofClaim} onChange={setProofClaim} />
        <Field label="Proof URL (https)" value={proofUrl} onChange={setProofUrl} placeholder="https://" />
      </div>
      <Area label="Do-not-pitch / coming-soon terms" value={doNotPitch} onChange={setDoNotPitch} />
      <Area label="Initial suppression domains" value={suppress} onChange={setSuppress} placeholder="competitors and customers" />
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create workspace"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => router.push("/")}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
}) {
  const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} required={required} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Area({
  label,
  value,
  onChange,
  required,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
}) {
  const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} value={value} required={required} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
