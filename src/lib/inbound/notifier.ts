import type { FetchLike } from "../providers/http";
import { resolveProviderEnv } from "../security/runtime-env";
import type { InboundNotification, InboundNotifierProvider, NotificationResult } from "./types";

type Env = Record<string, string | undefined>;

export function formatSlackPayload(message: InboundNotification): string {
  return `New inbound lead #${message.leadId} · ${message.route} · Owner: ${message.owner}\n${message.brief}`;
}

/** Slack treats &, < and > as control characters. */
const escapeSlack = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export class DryRunSlackNotifier implements InboundNotifierProvider {
  readonly name = "dry-run-slack";

  async notify(message: InboundNotification): Promise<NotificationResult> {
    return { status: "dry_run", error: null, payload: formatSlackPayload(message) };
  }
}

export class SlackWebhookNotifier implements InboundNotifierProvider {
  readonly name = "slack-webhook";

  constructor(
    private readonly webhookUrl: string,
    private readonly fetcher: FetchLike = fetch,
    private readonly timeoutMs = 5_000,
  ) {}

  async notify(message: InboundNotification): Promise<NotificationResult> {
    const payload = formatSlackPayload(message);
    const fail = (error: string): NotificationResult => ({ status: "failed", error, payload });
    if (!/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/.test(this.webhookUrl)) {
      return fail("SLACK_INBOUND_WEBHOOK_URL is not a Slack incoming webhook URL");
    }
    try {
      const response = await this.fetcher(this.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: escapeSlack(payload), unfurl_links: false, unfurl_media: false }),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return fail(`Slack returned HTTP ${response.status}`);
      return { status: "sent", error: null, payload };
    } catch (error) {
      // Error messages can echo the webhook URL, so only the error name is kept.
      const name = error instanceof Error ? error.name : "Error";
      return fail(name === "TimeoutError" ? "Slack request timed out" : "Slack request failed");
    }
  }
}

export function getInboundNotifier(env: Env = process.env): InboundNotifierProvider {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  const url = env.SLACK_INBOUND_WEBHOOK_URL?.trim();
  return url ? new SlackWebhookNotifier(url) : new DryRunSlackNotifier();
}
