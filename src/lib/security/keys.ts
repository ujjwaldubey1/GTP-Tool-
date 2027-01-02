export const BYOK_KEY_NAMES = [
  "EXA_API_KEY",
  "HUNTER_API_KEY",
  "ZEROBOUNCE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "RESEND_API_KEY",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
  "OUTBOUND_FROM_EMAIL",
  "SLACK_INBOUND_WEBHOOK_URL",
  "HUBSPOT_ACCESS_TOKEN",
  "ATTIO_API_KEY",
] as const;

export type ByokKeyName = (typeof BYOK_KEY_NAMES)[number];

export type SecretSource = "byok" | "env" | "none";

export type WorkspaceSecretStatus = {
  keyName: ByokKeyName;
  configured: boolean;
  source: SecretSource;
  last4: string | null;
  updatedAt: string | null;
};

export function isByokKeyName(value: string): value is ByokKeyName {
  return (BYOK_KEY_NAMES as readonly string[]).includes(value);
}

export function last4Of(value: string): string {
  const trimmed = value.trim();
  return trimmed.length <= 4 ? trimmed : trimmed.slice(-4);
}
