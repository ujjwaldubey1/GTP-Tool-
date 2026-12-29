import { ProviderError, type EmailVerifierProvider, type EmailVerifierResult, type VerificationVerdict } from "./enrichment-types";
import { requestJson, type FetchLike } from "./http";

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
