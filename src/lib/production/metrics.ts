import { getStore, type Repository, type WeeklyMetrics } from "../db";
import type { WeeklyMetricsInput } from "../db/production";

const DAY = 86_400_000;

/** The Monday (UTC) that starts the ISO week containing `date`. */
export function isoWeekStart(date: Date = new Date()): string {
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const offset = (new Date(midnight).getUTCDay() + 6) % 7;
  return new Date(midnight - offset * DAY).toISOString().slice(0, 10);
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function computeWeeklyMetrics(weekStart: string = isoWeekStart(), repo: Repository = getStore().repo): WeeklyMetricsInput {
  const start = new Date(`${weekStart}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || Number.isNaN(start.getTime()) || isoWeekStart(start) !== weekStart) {
    throw new Error("week_start must be a Monday in YYYY-MM-DD form");
  }
  const week = repo.readWeekActivity(start.toISOString(), new Date(start.getTime() + 7 * DAY).toISOString());
  return {
    weekStart,
    rowsKept: week.shortlisted.filter((a) => !repo.isDomainSuppressed(a.domain)).length,
    draftsQueued: week.drafts,
    sendsCount: week.sends,
    hardBouncesCount: week.hardBounces,
    bounceRate: week.sends ? week.hardBounces / week.sends : 0,
    repliesCount: week.replies.length,
    optOutsCount: week.replies.filter((r) => r === "opt_out").length,
    meetingsCount: week.replies.filter((r) => r === "positive_meeting").length,
    inboundCount: week.inbound.length,
    inboundMedianMs: median(week.inbound.filter((ms): ms is number => ms !== null)),
  };
}

export function computeAndSaveWeeklyMetrics(weekStart: string = isoWeekStart(), options: { repo?: Repository; actor?: string; runId?: number | null } = {}): WeeklyMetrics {
  const repo = options.repo ?? getStore().repo;
  return repo.upsertWeeklyMetrics(computeWeeklyMetrics(weekStart, repo), { actor: options.actor ?? "metrics", runId: options.runId ?? null });
}
