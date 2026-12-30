import { handleWebhookRequest } from "../../../../lib/production/http";

export async function POST(request: Request) {
  return handleWebhookRequest(request);
}
