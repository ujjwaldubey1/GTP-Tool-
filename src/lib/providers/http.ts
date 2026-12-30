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
  return profileUrl && /^https:\/\/(?:www\.)?linkedin\.com\/in\/[^/]+/.test(profileUrl) ? profileUrl : null;
}

const SECRET_QUERY = /([?&](?:api_key|api|access_token|token|key)=)[^&]*/gi;

/** Strip secret query parameters from a URL before it is logged or thrown. */
export function redactUrl(url: string): string {
  return url.replace(SECRET_QUERY, "$1[redacted]");
}

export function redactSecrets<T>(value: T, secrets: string[]): T {
  const active = secrets.filter((s) => s.length >= 4);
  if (value === undefined || value === null) return value;
  let text = typeof value === "string" ? value : JSON.stringify(value);
  text = redactUrl(text);
  for (const secret of active) {
    text = text.split(secret).join("[redacted]").split(encodeURIComponent(secret)).join("[redacted]");
  }
  return (typeof value === "string" ? text : JSON.parse(text)) as T;
}

export function splitPersonName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}
