const DAY_MS = 86_400_000;

function parts(epochMs: number, timeZone: string): Record<string, number> {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(epochMs))) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return values;
}

export function localDateOf(epochMs: number, timeZone: string): string {
  const value = parts(epochMs, timeZone);
  return `${String(value.year).padStart(4, "0")}-${String(value.month).padStart(2, "0")}-${String(value.day).padStart(2, "0")}`;
}

export function addDays(isoDate: string, days: number): string {
  const epoch = Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS;
  return new Date(epoch).toISOString().slice(0, 10);
}

export function daysBetween(fromIsoDate: string, toIsoDate: string): number {
  return Math.round(
    (Date.parse(`${toIsoDate}T00:00:00Z`) - Date.parse(`${fromIsoDate}T00:00:00Z`)) / DAY_MS,
  );
}

function offsetMs(epochMs: number, timeZone: string): number {
  const value = parts(epochMs, timeZone);
  const asUtc = Date.UTC(
    value.year ?? 1970,
    (value.month ?? 1) - 1,
    value.day ?? 1,
    value.hour ?? 0,
    value.minute ?? 0,
    value.second ?? 0,
  );
  return asUtc - Math.floor(epochMs / 1_000) * 1_000;
}

export function localTimeToEpochSeconds(
  isoDate: string,
  minutesAfterMidnight: number,
  timeZone: string,
): number {
  const naive = Date.parse(`${isoDate}T00:00:00Z`) + minutesAfterMidnight * 60_000;
  const first = naive - offsetMs(naive, timeZone);
  const settled = naive - offsetMs(first, timeZone);
  return Math.floor(settled / 1_000);
}

export function localDateTimeText(isoDate: string, minutesAfterMidnight: number): string {
  const hours = Math.floor(minutesAfterMidnight / 60);
  const minutes = minutesAfterMidnight % 60;
  return `${isoDate}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}
