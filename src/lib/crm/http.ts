import type { FetchLike } from "../providers/http";
import { safeCrmError } from "./redact";

export async function requestCrm(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  secrets: string[],
  provider: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    throw new Error(safeCrmError(new Error(name === "TimeoutError" ? `${provider} request timed out` : `${provider} network error`), secrets));
  }
  if (response.status === 429) throw new Error(`${provider} returned HTTP 429`);
  const text = await response.text();
  if (!text.trim()) {
    if (response.status < 200 || response.status >= 300) throw new Error(`${provider} returned HTTP ${response.status}`);
    return { status: response.status, body: {} };
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text) as unknown;
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new Error(`${provider} returned HTTP ${response.status}: non-JSON response`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(safeCrmError(new Error(`${provider} returned HTTP ${response.status}`), secrets));
  }
  return { status: response.status, body };
}
