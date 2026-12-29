import { ProviderError } from "./enrichment-types";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function requestJson(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    throw new ProviderError(name === "TimeoutError" ? "request timed out" : "network error");
  }
  const text = await response.text();
  try {
    const body = JSON.parse(text);
    return { status: response.status, body: body && typeof body === "object" ? body : {} };
  } catch {
    throw new ProviderError(`HTTP ${response.status}: non-JSON response`, { status: response.status });
  }
}

export function linkedinUrl(profileUrl: string | null): string | null {
  return profileUrl && /^https:\/\/linkedin\.com\/in\/[^/]+/.test(profileUrl) ? profileUrl : null;
}
