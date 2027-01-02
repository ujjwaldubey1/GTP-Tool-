import { handleStripeWebhookRequest } from "../../../../lib/billing/http";

export async function POST(request: Request) {
  return handleStripeWebhookRequest(request);
}
