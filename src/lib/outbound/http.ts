import { getStore } from "../db";
import { json } from "../production/http";
import { verifyCronSecret } from "../production/signature";
import { processAllWorkspaceQueues } from "./queue";

export async function handleSendQueueCronRequest(request: Request): Promise<Response> {
  if (!verifyCronSecret(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    try {
      getStore().repo.recordDecision({ entityType: "run", action: "cron_unauthorized", outcome: "rejected", reason: "missing or invalid cron credentials" }, { actor: "cron" });
    } catch {
      // The 401 still stands if logging is unavailable.
    }
    return json(401, { error: "unauthorized" });
  }
  try {
    const report = await processAllWorkspaceQueues({ actor: "cron", dryRun: process.env.ENABLE_LIVE_SEND !== "true" });
    return json(200, { status: "completed", sent: report.sent, deferred: report.deferred, canceled: report.canceled, skipped: report.skipped, workspaces: report.workspaces });
  } catch (error) {
    console.error("send-queue cron failed", error instanceof Error ? error.name : "Error");
    return json(500, { error: "send queue failed" });
  }
}
