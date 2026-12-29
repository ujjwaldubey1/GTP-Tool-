import type { Repository } from "../db";

export const BOUNCE_WARNING_RATE = 0.02;

export type BounceHealth = {
  verified: number;
  valid: number;
  catchAll: number;
  invalid: number;
  unknown: number;
  sent: number;
  bounced: number;
  rate: number;
  basis: "logged" | "estimated";
  warning: boolean;
};

/**
 * Uses logged hard bounces once sends exist. Before that, estimates the rate as the
 * share of retained emails that are known invalid.
 */
export function computeBounceHealth(input: {
  verdicts: Partial<Record<string, number>>;
  retained: { email: string | null; emailVerificationStatus: string }[];
  sent: number;
  bounced: number;
}): BounceHealth {
  const v = (k: string) => input.verdicts[k] ?? 0;
  const counts = { valid: v("valid"), catchAll: v("catch_all"), invalid: v("invalid"), unknown: v("unknown") };
  const verified = counts.valid + counts.catchAll + counts.invalid + counts.unknown;
  const stored = input.retained.filter((p) => p.email);
  const logged = input.sent > 0;
  const rate = logged
    ? input.bounced / input.sent
    : stored.length
      ? stored.filter((p) => p.emailVerificationStatus === "invalid").length / stored.length
      : 0;
  return {
    verified,
    ...counts,
    sent: input.sent,
    bounced: input.bounced,
    rate,
    basis: logged ? "logged" : "estimated",
    warning: rate >= BOUNCE_WARNING_RATE,
  };
}

export function getBounceHealth(repo: Repository): BounceHealth {
  return computeBounceHealth({
    verdicts: repo.countVerdicts(),
    retained: repo.listPeople(),
    sent: repo.countEvents("email.sent"),
    bounced: repo.countEvents("email.hard_bounce"),
  });
}
