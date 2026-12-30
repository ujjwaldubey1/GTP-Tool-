import { SEND_LIMITS, UNSUBSCRIBE_LINE } from "../domain/constants";
import { normalizeEmail } from "../domain/normalize";
import { requestJson, type FetchLike } from "../providers/http";
import { resolveProviderEnv } from "../security/runtime-env";
import type { OutboundEmail, SendProvider } from "./types";

type Env = Record<string, string | undefined>;

export function isLiveSendEnabled(env: Env = process.env): boolean {
  return env.ENABLE_LIVE_SEND === "true";
}

export function readSendCap(value: string | number | undefined): number {
  const n = typeof value === "number" ? value : Number(value?.trim() || NaN);
  if (!Number.isInteger(n) || n < 1) return SEND_LIMITS.defaultMaxPerDay;
  return Math.min(n, SEND_LIMITS.maxPerDayCeiling);
}

function assertPayload(email: OutboundEmail) {
  if (!normalizeEmail(email.to)) throw new Error("invalid recipient");
  if (!email.subject.trim() || /[\r\n]/.test(email.subject)) throw new Error("invalid subject");
  if (!email.text.endsWith(UNSUBSCRIBE_LINE)) throw new Error("missing unsubscribe line");
}

/** Records nothing externally. The sender stores the payload in the sends table. */
export class DryRunSendProvider implements SendProvider {
  readonly name = "dry-run";
  readonly mode = "dry_run" as const;

  async send(email: OutboundEmail): Promise<{ messageId: string }> {
    assertPayload(email);
    return { messageId: `dry-run-${email.idempotencyKey}` };
  }
}

export class ResendSendProvider implements SendProvider {
  readonly name = "resend";
  readonly mode = "live" as const;

  constructor(
    private readonly env: Env = process.env,
    private readonly fetcher: FetchLike = fetch,
  ) {
    this.credentials();
  }

  private credentials() {
    if (!isLiveSendEnabled(this.env)) throw new Error("ENABLE_LIVE_SEND is not true");
    const apiKey = this.env.RESEND_API_KEY?.trim();
    const from = normalizeEmail(this.env.OUTBOUND_FROM_EMAIL);
    if (!apiKey) throw new Error("Missing RESEND_API_KEY");
    if (!from) throw new Error("Missing or invalid OUTBOUND_FROM_EMAIL");
    return { apiKey, from };
  }

  async send(email: OutboundEmail): Promise<{ messageId: string }> {
    const { apiKey, from } = this.credentials();
    assertPayload(email);
    const { status, body } = await requestJson(
      this.fetcher,
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": email.idempotencyKey },
        body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text }),
      },
      20_000,
    );
    if (status < 200 || status >= 300 || typeof body.id !== "string") throw new Error(`resend returned HTTP ${status}`);
    return { messageId: body.id };
  }
}

export function getSendProvider(env: Env = process.env): SendProvider {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  return isLiveSendEnabled(env) ? new ResendSendProvider(env) : new DryRunSendProvider();
}
