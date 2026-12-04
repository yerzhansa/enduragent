import { AthleteHomeIdentitySchema, type AthleteHomeIdentity } from "@enduragent/coach-contract";

export interface TelegramPowerStateRecord {
  readonly schemaVersion: 2;
  readonly athleteHome: AthleteHomeIdentity;
  readonly gapStartedAt: string | null;
  readonly lastSuccessfulPollAt: string | null;
  readonly suspendedAt: string | null;
  readonly warningDetectedAt: string | null;
}

export class TelegramPowerStateScopeMismatch extends Error {}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

export function canonicalTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 40) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return undefined;
  const canonical = new Date(parsed).toISOString();
  return canonical === value ? canonical : undefined;
}

export function parseState(
  contents: string,
  athleteHome: AthleteHomeIdentity,
): TelegramPowerStateRecord | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  const parsedHome = AthleteHomeIdentitySchema.safeParse(record.athleteHome);
  const suspendedAt =
    record.suspendedAt === null ? null : (canonicalTimestamp(record.suspendedAt) ?? undefined);
  const warningDetectedAt =
    record.warningDetectedAt === null
      ? null
      : (canonicalTimestamp(record.warningDetectedAt) ?? undefined);
  if (parsedHome.success && parsedHome.data !== athleteHome) {
    throw new TelegramPowerStateScopeMismatch();
  }
  if (!parsedHome.success || suspendedAt === undefined || warningDetectedAt === undefined) {
    return undefined;
  }
  if (
    record.schemaVersion === 1 &&
    exactKeys(record, ["athleteHome", "schemaVersion", "suspendedAt", "warningDetectedAt"])
  ) {
    return {
      schemaVersion: 2,
      athleteHome,
      gapStartedAt: suspendedAt,
      lastSuccessfulPollAt: null,
      suspendedAt,
      warningDetectedAt,
    };
  }
  if (
    record.schemaVersion !== 2 ||
    !exactKeys(record, [
      "athleteHome",
      "gapStartedAt",
      "lastSuccessfulPollAt",
      "schemaVersion",
      "suspendedAt",
      "warningDetectedAt",
    ])
  ) {
    return undefined;
  }
  const gapStartedAt =
    record.gapStartedAt === null ? null : (canonicalTimestamp(record.gapStartedAt) ?? undefined);
  const lastSuccessfulPollAt =
    record.lastSuccessfulPollAt === null
      ? null
      : (canonicalTimestamp(record.lastSuccessfulPollAt) ?? undefined);
  if (gapStartedAt === undefined || lastSuccessfulPollAt === undefined) return undefined;
  return {
    schemaVersion: 2,
    athleteHome,
    gapStartedAt,
    lastSuccessfulPollAt,
    suspendedAt,
    warningDetectedAt,
  };
}

export function emptyState(athleteHome: AthleteHomeIdentity): TelegramPowerStateRecord {
  return {
    schemaVersion: 2,
    athleteHome,
    gapStartedAt: null,
    lastSuccessfulPollAt: null,
    suspendedAt: null,
    warningDetectedAt: null,
  };
}
