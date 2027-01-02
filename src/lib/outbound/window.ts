import type { SendSettings } from "../db/sequences";

export type SendWindowSettings = Pick<SendSettings, "timezone" | "sendWindowStartHour" | "sendWindowEndHour" | "weekdaysOnly">;

const WEEKEND = new Set(["Sat", "Sun"]);

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return "UTC";
  }
}

function zoned(date: Date, timeZone: string): { weekday: string; hour: number } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: safeZone(timeZone),
    hourCycle: "h23",
    weekday: "short",
    hour: "2-digit",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((part) => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  return { weekday: parts.weekday ?? "Mon", hour: Number.isFinite(hour) ? hour : 0 };
}

/** True when `date` falls inside the workspace send window. */
export function isWithinSendWindow(date: Date, settings: SendWindowSettings): boolean {
  const z = zoned(date, settings.timezone);
  if (settings.weekdaysOnly && WEEKEND.has(z.weekday)) return false;
  return z.hour >= settings.sendWindowStartHour && z.hour < settings.sendWindowEndHour;
}

/** Next instant at or after `date` that is inside the send window. */
export function nextSendWindowStart(date: Date, settings: SendWindowSettings): Date {
  if (isWithinSendWindow(date, settings)) return date;
  let cursor = date.getTime();
  const limit = cursor + 14 * 24 * 60 * 60 * 1000;
  while (cursor <= limit) {
    cursor += 60_000;
    const candidate = new Date(cursor);
    if (!isWithinSendWindow(candidate, settings)) continue;
    let start = candidate.getTime();
    while (start - 60_000 >= date.getTime() && isWithinSendWindow(new Date(start - 60_000), settings)) {
      start -= 60_000;
    }
    return new Date(start);
  }
  return new Date(limit);
}

export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export function toUtcIso(date: Date): string {
  return date.toISOString();
}
