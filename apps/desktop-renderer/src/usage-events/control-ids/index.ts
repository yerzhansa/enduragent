import { CALENDAR_CONTROL_IDS } from "./calendar";
import { COACH_CONTROL_IDS } from "./coach";
import { REVIEW_CONTROL_IDS } from "./review";
import { SETTINGS_CONTROL_IDS } from "./settings";
import { SHELL_CONTROL_IDS } from "./shell";

export const USAGE_CONTROL_IDS = [
  ...COACH_CONTROL_IDS,
  ...CALENDAR_CONTROL_IDS,
  ...REVIEW_CONTROL_IDS,
  ...SETTINGS_CONTROL_IDS,
  ...SHELL_CONTROL_IDS,
] as const;

export type UsageControlId = (typeof USAGE_CONTROL_IDS)[number];

const KNOWN: ReadonlySet<string> = new Set(USAGE_CONTROL_IDS);

export function isUsageControlId(value: string): value is UsageControlId {
  return KNOWN.has(value);
}
