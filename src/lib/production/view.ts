import type { Repository, WebhookDelivery, WeeklyMetrics } from "../db";
import type { WeeklyMetricsInput } from "../db/production";
import { checkHealth, type HealthReport } from "./health";
import { computeWeeklyMetrics } from "./metrics";
import type { MondayFunnel } from "./monday-run";

export type LastMondayRun = { runId: number | null; at: string; dryRun: boolean; enrichmentNote: string; funnel: MondayFunnel };

export type ProductionView = {
  current: WeeklyMetricsInput;
  history: WeeklyMetrics[];
  lastRun: LastMondayRun | null;
  deliveries: WebhookDelivery[];
  health: HealthReport;
};

export function loadProductionView(repo: Repository): ProductionView {
  const event = repo.latestEvent("monday.funnel");
  const d = event?.details ?? {};
  const n = (k: keyof MondayFunnel) => (typeof d[k] === "number" ? (d[k] as number) : 0);
  return {
    current: computeWeeklyMetrics(undefined, repo),
    history: repo.listWeeklyMetrics(),
    lastRun: event
      ? {
          runId: event.runId,
          at: event.timestamp,
          dryRun: d.dryRun === true,
          enrichmentNote: typeof d.enrichmentNote === "string" ? d.enrichmentNote : "",
          funnel: {
            total: n("total"), suppressed: n("suppressed"), disqualified: n("disqualified"), held: n("held"), qualified: n("qualified"),
            enriched: n("enriched"), enrichmentsUsed: n("enrichmentsUsed"), enrichmentCap: n("enrichmentCap"), candidates: n("candidates"),
            deduped: n("deduped"), capped: n("capped"), draftCap: n("draftCap"), dropped: n("dropped"), queued: n("queued"),
          },
        }
      : null,
    deliveries: repo.listWebhookDeliveries(),
    health: checkHealth({ repo }),
  };
}
