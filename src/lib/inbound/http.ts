import { captureInbound, inboundRequestSchema, processInboundLead, recoverStaleInbound, type InboundOptions } from "./service";
import { getStore } from "../db";
import { isWorkspaceSlug, runWithWorkspace } from "../workspace/context";

const MAX_BODY_BYTES = 2_000;

function reply(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Saves the lead and schedules enrichment after the response is sent. */
export async function handleInboundRequest(request: Request, schedule: (task: () => Promise<void>) => void, options: InboundOptions = {}): Promise<Response> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return reply(415, { ok: false, error: "Send JSON with an email field." });
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return reply(413, { ok: false, error: "Request is too large." });
    body = JSON.parse(text);
  } catch {
    return reply(400, { ok: false, error: "Send JSON with an email field." });
  }
  const parsed = inboundRequestSchema.safeParse(body);
  if (!parsed.success) return reply(400, { ok: false, error: "Enter a valid work email." });

  const slug = new URL(request.url).searchParams.get("workspace")?.trim() ?? "";
  const workspaceId = isWorkspaceSlug(slug) && getStore().repo.getWorkspace(slug) ? slug : null;

  const run = async () => {
  try {
    const { lead, duplicate } = captureInbound(parsed.data.email, options);
    if (!duplicate) {
      schedule(async () => {
        await processInboundLead(lead.id, options);
        await recoverStaleInbound(options);
      });
    }
    return reply(duplicate ? 200 : 202, {
      ok: true,
      id: lead.id,
      status: duplicate ? "duplicate" : lead.status,
      message: "Thanks. We received your request.",
    });
  } catch (error) {
    console.error("inbound capture failed", error instanceof Error ? error.name : "Error");
    return reply(500, { ok: false, error: "We could not save your request. Please try again." });
  }
  };
  return workspaceId ? runWithWorkspace(workspaceId, run) : run();
}
