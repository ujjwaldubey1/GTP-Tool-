import { getStore } from "../db";
import { PLAN_TIERS, type PlanTier } from "../domain/constants";
import { setWorkspacePlan } from "./plans";
import { verifyStripeWebhookSignature } from "./providers";

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleStripeWebhookRequest(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!verifyStripeWebhookSignature(rawBody, request.headers.get("stripe-signature"), secret)) {
    try {
      getStore().repo.recordDecision(
        { entityType: "run", action: "stripe_signature_invalid", outcome: "rejected", reason: "Stripe signature did not verify" },
        { actor: "stripe" },
      );
    } catch {
      // 401 still stands.
    }
    return json(401, { error: "unauthorized" });
  }

  try {
    const payload = JSON.parse(rawBody) as { type?: string; data?: { object?: Record<string, unknown> } };
    const object = payload.data?.object ?? {};
    const workspaceId = typeof object.client_reference_id === "string" ? object.client_reference_id : typeof object.metadata === "object" && object.metadata && "workspace_id" in object.metadata ? String((object.metadata as { workspace_id?: unknown }).workspace_id ?? "") : "";
    const tierRaw = typeof object.metadata === "object" && object.metadata && "plan_tier" in object.metadata ? String((object.metadata as { plan_tier?: unknown }).plan_tier ?? "") : "";
    if (workspaceId && (PLAN_TIERS as readonly string[]).includes(tierRaw) && getStore().repo.getWorkspace(workspaceId)) {
      setWorkspacePlan(workspaceId, tierRaw as PlanTier, { actor: "stripe" });
    }
    return json(200, { received: true });
  } catch {
    return json(400, { error: "invalid payload" });
  }
}
