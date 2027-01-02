export function safeCrmError(error: unknown, secrets: string[]): string {
  let message = error instanceof Error ? error.message : "crm request failed";
  for (const secret of secrets.filter((value) => value.length >= 4)) {
    message = message.split(secret).join("[redacted]");
  }
  return message.slice(0, 300);
}

export function nonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
