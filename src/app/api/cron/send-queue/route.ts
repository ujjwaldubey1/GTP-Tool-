import { handleSendQueueCronRequest } from "../../../../lib/outbound/http";

export const maxDuration = 300;

export async function POST(request: Request) {
  return handleSendQueueCronRequest(request);
}

/** Vercel Cron calls this path with GET. */
export async function GET(request: Request) {
  return handleSendQueueCronRequest(request);
}
