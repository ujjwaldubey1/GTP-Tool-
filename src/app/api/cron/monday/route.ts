import { handleCronRequest } from "../../../../lib/production/http";

export const maxDuration = 300;

export async function POST(request: Request) {
  return handleCronRequest(request);
}

/** Vercel Cron calls this path with GET. */
export async function GET(request: Request) {
  return handleCronRequest(request);
}
