import { getStore } from "../db";
import { PRODUCTION_LIMITS } from "../domain/constants";
import { processExaMonitorWebhook } from "./exa-webhook";
import { checkHealth } from "./health";
import { mondayRunDoneThisWeek, runMondayLoop } from "./monday-run";
import { verifyCronSecret } from "./signature";

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleWebhookRequest(request: Request): Promise<Response> {
  try {
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > PRODUCTION_LIMITS.webhookMaxBytes) return json(413, { error: "payload too large" });
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody) > PRODUCTION_LIMITS.webhookMaxBytes) return json(413, { error: "payload too large" });
    const { httpStatus, ...body } = processExaMonitorWebhook(rawBody, request.headers.get("exa-signature"), { format: request.headers.get("exa-webhook-format") });
    return httpStatus === 401 ? json(401, { error: "unauthorized" }) : json(httpStatus, body);
  } catch (error) {
    console.error("webhook failed", error instanceof Error ? error.name : "Error");
    return json(500, { error: "webhook processing failed" });
  }
}

export async function handleCronRequest(request: Request): Promise<Response> {
  if (!verifyCronSecret(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    try {
      getStore().repo.recordDecision({ entityType: "run", action: "cron_unauthorized", outcome: "rejected", reason: "missing or invalid cron credentials" }, { actor: "cron" });
    } catch {
      // The 401 still stands if logging is unavailable.
    }
    return json(401, { error: "unauthorized" });
  }
  try {
    const { repo } = getStore();
    if (mondayRunDoneThisWeek(repo)) return json(200, { status: "already_ran" });
    const report = await runMondayLoop({ actor: "cron" });
    return json(200, { status: "completed", runId: report.run.id, dryRun: report.dryRun, funnel: report.funnel, metrics: report.metrics, emailsSent: report.emailsSent });
  } catch (error) {
    console.error("cron failed", error instanceof Error ? error.name : "Error");
    return json(500, { error: "monday run failed" });
  }
}

export function handleHealthRequest(): Response {
  const report = checkHealth();
  return json(report.status === "ok" ? 200 : 503, report);
}
