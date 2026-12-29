import type { EvidenceKind, SignalType } from "../domain/constants";
import { normalizeDomain } from "../domain/normalize";

export const SCORE_MAX = { fit: 40, timing: 25, strength: 20, source: 15 } as const;

/** How directly each signal type maps to a live Knox Labs offering (0-20). */
export const SIGNAL_TYPE_FIT: Record<SignalType, number> = {
  contract_deployment: 20,
  launch_or_funding: 18,
  security_hiring: 16,
  new_security_leader: 14,
  leadership_post: 12,
  category_incident: 8,
};

export const EVIDENCE_STRENGTH: Record<EvidenceKind, number> = {
  first_hand: 14,
  reported: 10,
  inferred: 4,
};

/** Used when an account has no provider ICP score, such as a CSV import. */
export const DEFAULT_ICP_FIT = 50;

const CODE_HOSTS = ["github.com", "gitlab.com", "etherscan.io", "basescan.org", "arbiscan.io", "solscan.io", "aptoscan.com", "suiscan.xyz"];
const NEWS_HOSTS = [
  "coindesk.com", "theblock.co", "decrypt.co", "blockworks.co", "cointelegraph.com",
  "techcrunch.com", "reuters.com", "bloomberg.com", "fortune.com", "axios.com",
];
const SOCIAL_HOSTS = ["x.com", "twitter.com", "linkedin.com", "medium.com", "mirror.xyz", "substack.com", "reddit.com"];

export type ScoreInput = {
  accountDomain: string;
  icpFitScore: number | null;
  signalType: SignalType;
  signalDate: string;
  sourceUrl: string;
  evidenceKind: EvidenceKind;
  /** Number of other distinct signals known for the same account. */
  otherSignalCount: number;
  now: Date;
};

export type Score = { fit: number; timing: number; strength: number; source: number; total: number };

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value)));

function hostMatches(host: string, list: string[]) {
  return list.some((d) => host === d || host.endsWith(`.${d}`));
}

export function fitScore(icpFitScore: number | null, signalType: SignalType): number {
  const icp = clamp(icpFitScore ?? DEFAULT_ICP_FIT, 100);
  return clamp((icp / 100) * 20 + SIGNAL_TYPE_FIT[signalType], SCORE_MAX.fit);
}

export function timingScore(signalDate: string, now: Date): number {
  const ageDays = Math.floor((now.getTime() - Date.parse(`${signalDate}T00:00:00Z`)) / 86_400_000);
  if (ageDays <= 7) return 25;
  if (ageDays <= 14) return 22;
  if (ageDays <= 30) return 18;
  if (ageDays <= 60) return 12;
  if (ageDays <= 90) return 7;
  if (ageDays <= 180) return 3;
  return 0;
}

export function strengthScore(evidenceKind: EvidenceKind, otherSignalCount: number): number {
  const boost = Math.min(Math.max(otherSignalCount, 0), 3) * 2;
  return clamp(EVIDENCE_STRENGTH[evidenceKind] + boost, SCORE_MAX.strength);
}

export function sourceScore(sourceUrl: string, accountDomain: string): number {
  const host = normalizeDomain(sourceUrl);
  if (!host) return 0;
  if (host === accountDomain || host.endsWith(`.${accountDomain}`)) return 15;
  if (hostMatches(host, CODE_HOSTS)) return 13;
  if (hostMatches(host, NEWS_HOSTS)) return 11;
  if (hostMatches(host, SOCIAL_HOSTS)) return 7;
  return 5;
}

export function scoreSignal(input: ScoreInput): Score {
  const fit = fitScore(input.icpFitScore, input.signalType);
  const timing = timingScore(input.signalDate, input.now);
  const strength = strengthScore(input.evidenceKind, input.otherSignalCount);
  const source = sourceScore(input.sourceUrl, input.accountDomain);
  return { fit, timing, strength, source, total: fit + timing + strength + source };
}

export function buildWhyNow(signal: { description: string; signalDate: string; sourceUrl: string }): string {
  const fact = signal.description.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const clipped = fact.length > 240 ? `${fact.slice(0, 237).trimEnd()}...` : fact;
  return `Why now: ${clipped} (${signal.signalDate}, ${signal.sourceUrl}).`;
}
