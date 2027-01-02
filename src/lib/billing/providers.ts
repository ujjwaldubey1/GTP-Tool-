import { createHmac, timingSafeEqual } from "node:crypto";
import type { PlanTier } from "../domain/constants";
import { setWorkspacePlan } from "./plans";

export type BillingCheckout = { mode: "dry_run" | "stripe"; url: string | null; planTier: PlanTier };

export interface BillingProvider {
  readonly name: "dry_run" | "stripe";
  changePlan(workspaceId: string, tier: PlanTier): Promise<BillingCheckout>;
}

export class DryRunBillingProvider implements BillingProvider {
  readonly name = "dry_run" as const;
  async changePlan(workspaceId: string, tier: PlanTier): Promise<BillingCheckout> {
    setWorkspacePlan(workspaceId, tier, { actor: "billing" });
    return { mode: "dry_run", url: null, planTier: tier };
  }
}

export class StripeBillingProvider implements BillingProvider {
  readonly name = "stripe" as const;
  constructor(private readonly env: Record<string, string | undefined> = process.env) {}
  async changePlan(workspaceId: string, tier: PlanTier): Promise<BillingCheckout> {
    if (!this.env.STRIPE_SECRET_KEY?.trim()) return new DryRunBillingProvider().changePlan(workspaceId, tier);
    return { mode: "stripe", url: `https://checkout.stripe.com/c/pay/stub_${workspaceId}_${tier}`, planTier: tier };
  }
}

export function getBillingProvider(env: Record<string, string | undefined> = process.env): BillingProvider {
  return env.STRIPE_SECRET_KEY?.trim() ? new StripeBillingProvider(env) : new DryRunBillingProvider();
}

function hmac(secret: string, payload: string): Buffer {
  return createHmac("sha256", secret).update(payload, "utf8").digest();
}

/** Stripe-Signature: t=<unix>,v1=<hex> over `<t>.<body>`. */
export function verifyStripeWebhookSignature(rawBody: string, header: string | null | undefined, secret: string | null | undefined, now = new Date()): boolean {
  const key = secret?.trim();
  const value = header?.trim();
  if (!key || !value) return false;
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of value.split(",")) {
    const cut = part.indexOf("=");
    if (cut < 0) continue;
    const name = part.slice(0, cut).trim();
    const content = part.slice(cut + 1).trim();
    if (name === "t") timestamp = content;
    if (name === "v1") signatures.push(content);
  }
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || signatures.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > 300) return false;
  const expected = hmac(key, `${timestamp}.${rawBody}`);
  return signatures.some((candidate) => {
    if (!/^[0-9a-f]{64}$/i.test(candidate)) return false;
    const actual = Buffer.from(candidate, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
}

export function signStripePayload(rawBody: string, secret: string, now = new Date()): string {
  const t = Math.floor(now.getTime() / 1000);
  const v1 = hmac(secret, `${t}.${rawBody}`).toString("hex");
  return `t=${t},v1=${v1}`;
}
