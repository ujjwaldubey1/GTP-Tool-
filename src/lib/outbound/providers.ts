import nodemailer from "nodemailer";
import { SEND_LIMITS, UNSUBSCRIBE_LINE } from "../domain/constants";
import { normalizeEmail } from "../domain/normalize";
import { requestJson, type FetchLike } from "../providers/http";
import { resolveProviderEnv } from "../security/runtime-env";
import type { OutboundEmail, SendProvider } from "./types";

type Env = Record<string, string | undefined>;

export type SmtpTransport = {
  sendMail: (mail: { from: string; to: string; subject: string; text: string }) => Promise<{ messageId?: string }>;
};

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

function smtpReady(env: Env): boolean {
  return !!(env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS?.trim() && normalizeEmail(env.OUTBOUND_FROM_EMAIL));
}

function resendReady(env: Env): boolean {
  return !!(env.RESEND_API_KEY?.trim() && normalizeEmail(env.OUTBOUND_FROM_EMAIL));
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
    const sender = email.from?.trim() || from;
    const { status, body } = await requestJson(
      this.fetcher,
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": email.idempotencyKey },
        body: JSON.stringify({ from: sender, to: [email.to], subject: email.subject, text: email.text }),
      },
      20_000,
    );
    if (status < 200 || status >= 300 || typeof body.id !== "string") throw new Error(`resend returned HTTP ${status}`);
    return { messageId: body.id };
  }
}

export class SmtpSendProvider implements SendProvider {
  readonly name = "smtp";
  readonly mode = "live" as const;

  constructor(
    private readonly env: Env = process.env,
    private readonly transport?: SmtpTransport,
  ) {
    this.credentials();
  }

  private credentials() {
    if (!isLiveSendEnabled(this.env)) throw new Error("ENABLE_LIVE_SEND is not true");
    const host = this.env.SMTP_HOST?.trim();
    const user = this.env.SMTP_USER?.trim();
    const pass = this.env.SMTP_PASS?.trim();
    const from = normalizeEmail(this.env.OUTBOUND_FROM_EMAIL);
    const port = Number(this.env.SMTP_PORT?.trim() || "587");
    if (!host) throw new Error("Missing SMTP_HOST");
    if (!user) throw new Error("Missing SMTP_USER");
    if (!pass) throw new Error("Missing SMTP_PASS");
    if (!from) throw new Error("Missing or invalid OUTBOUND_FROM_EMAIL");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Missing or invalid SMTP_PORT");
    return { host, user, pass, from, port };
  }

  async send(email: OutboundEmail): Promise<{ messageId: string }> {
    const { host, user, pass, from, port } = this.credentials();
    assertPayload(email);
    try {
      const transport =
        this.transport ??
        nodemailer.createTransport({
          host,
          port,
          secure: port === 465,
          auth: { user, pass },
        });
      const info = await transport.sendMail({ from: email.from?.trim() || from, to: email.to, subject: email.subject, text: email.text });
      if (!info.messageId) throw new Error("smtp send failed");
      return { messageId: info.messageId };
    } catch (error) {
      if (error instanceof Error && /^(smtp send failed|ENABLE_LIVE_SEND|Missing )/.test(error.message)) throw error;
      throw new Error("smtp send failed");
    }
  }
}

export function getSendProvider(env: Env = process.env): SendProvider {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  if (!isLiveSendEnabled(env)) return new DryRunSendProvider();
  const preferSmtp = env.SEND_PROVIDER?.trim().toLowerCase() === "smtp";
  if (preferSmtp || (!resendReady(env) && smtpReady(env))) return new SmtpSendProvider(env);
  return new ResendSendProvider(env);
}
