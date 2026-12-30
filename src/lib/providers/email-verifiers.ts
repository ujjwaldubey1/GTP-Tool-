import { HUNTER_TIMEOUT_MS } from "./email-finders";
import { ProviderError, type EmailVerifierProvider, type EmailVerifierResult, type VerificationVerdict } from "./enrichment-types";
import { requestJson, type FetchLike } from "./http";

export const DEFAULT_ZEROBOUNCE_BASE_URL = "https://api.zerobounce.net/v2";
export const ZEROBOUNCE_TIMEOUT_MS = 10_000;

const MILLIONVERIFIER_RESULTS: Record<string, VerificationVerdict> = {
  ok: "valid",
  catch_all: "catch_all",
  invalid: "invalid",
  disposable: "invalid",
  unknown: "unknown",
};

export class MillionVerifierProvider implements EmailVerifierProvider {
  readonly name = "millionverifier";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = 30_000,
  ) {}

  async verifyEmail(email: string): Promise<EmailVerifierResult> {
    const params = new URLSearchParams({ api: this.apiKey, email, timeout: "20" });
    const { status, body } = await requestJson(this.fetcher, `https://api.millionverifier.com/api/v3/?${params}`, {}, this.timeoutMs);
    const result = typeof body.result === "string" ? body.result : "";
    if (status >= 400 || result === "error" || (typeof body.error === "string" && body.error)) {
      throw new ProviderError(`millionverifier HTTP ${status}: ${String(body.error || result || "error")}`, body);
    }
    return { status: MILLIONVERIFIER_RESULTS[result] ?? "unknown", raw: body };
  }
}

const HUNTER_VERIFY: Record<string, VerificationVerdict> = {
  valid: "valid",
  accept_all: "catch_all",
  invalid: "invalid",
  disposable: "invalid",
  unknown: "unknown",
  webmail: "unknown",
};

const ZEROBOUNCE_VERIFY: Record<string, VerificationVerdict> = {
  valid: "valid",
  "catch-all": "catch_all",
  catch_all: "catch_all",
  invalid: "invalid",
  spamtrap: "invalid",
  abuse: "invalid",
  do_not_mail: "invalid",
  unknown: "unknown",
};

export class HunterEmailVerifier implements EmailVerifierProvider {
  readonly name = "hunter-verifier";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = HUNTER_TIMEOUT_MS,
  ) {}

  async verifyEmail(email: string): Promise<EmailVerifierResult> {
    const params = new URLSearchParams({ email });
    const { status, body } = await requestJson(
      this.fetcher,
      `https://api.hunter.io/v2/email-verifier?${params}`,
      { headers: { "X-API-KEY": this.apiKey } },
      this.timeoutMs,
    );
    if (status === 202) return { status: "unknown", raw: body };
    if (status === 429) throw new ProviderError("hunter HTTP 429: rate limited", body);
    if (status >= 400) {
      const id = (body.errors as { id?: string }[] | undefined)?.[0]?.id ?? "error";
      throw new ProviderError(`hunter HTTP ${status}: ${id}`, body);
    }
    const result = typeof (body.data as { status?: unknown } | undefined)?.status === "string"
      ? String((body.data as { status: string }).status)
      : "";
    return { status: HUNTER_VERIFY[result] ?? "unknown", raw: body };
  }
}

export class ZeroBounceEmailVerifier implements EmailVerifierProvider {
  readonly name = "zerobounce";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = ZEROBOUNCE_TIMEOUT_MS,
    private readonly baseUrl = DEFAULT_ZEROBOUNCE_BASE_URL,
  ) {}

  async verifyEmail(email: string): Promise<EmailVerifierResult> {
    const base = this.baseUrl.replace(/\/$/, "") || DEFAULT_ZEROBOUNCE_BASE_URL;
    const params = new URLSearchParams({ api_key: this.apiKey, email, ip_address: "" });
    const { status, body } = await requestJson(this.fetcher, `${base}/validate?${params}`, {}, this.timeoutMs);
    const errorText = typeof body.error === "string" ? body.error.split(this.apiKey).join("[redacted]") : "";
    if (status === 429) throw new ProviderError("zerobounce HTTP 429: rate limited", { error: errorText || "rate limited" });
    if (errorText || status >= 400) {
      throw new ProviderError(`zerobounce HTTP ${status}: ${errorText || "error"}`, { error: errorText || "error" });
    }
    const result = typeof body.status === "string" ? body.status.toLowerCase() : "";
    return { status: ZEROBOUNCE_VERIFY[result] ?? "unknown", raw: body };
  }
}

export class MockEmailVerifier implements EmailVerifierProvider {
  readonly name = "mock-verifier";
  calls: string[] = [];
  constructor(private readonly verdicts: VerificationVerdict | Error | Record<string, VerificationVerdict>) {}

  async verifyEmail(email: string): Promise<EmailVerifierResult> {
    this.calls.push(email);
    if (this.verdicts instanceof Error) throw this.verdicts;
    const status = typeof this.verdicts === "string" ? this.verdicts : (this.verdicts[email] ?? "unknown");
    return { status, raw: { mock: true, email, result: status } };
  }
}
