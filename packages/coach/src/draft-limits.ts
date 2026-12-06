import {
  PlanCreationFtpChoiceSchema,
  formatCivilDate,
  type PlanCreationDraft,
  type PlanCreationFtpChoice,
  type PlanCreationInput,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import {
  limitsOfAnswers,
  type CreationAvailability,
  type CreationLimitRule,
} from "@enduragent/sport-cycling";
import { z } from "zod";
import { legacyAnswerOf, type V1Answer } from "./plan-creation-v1.js";

type LegacyKey = "availability" | "restriction" | "commitments" | "ftp";

export interface DraftLimits {
  readonly availability: CreationAvailability;
  readonly rules: readonly CreationLimitRule[];
  readonly ftpChoice: PlanCreationFtpChoice | null;
}

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RULES_DETAIL_LIMIT = 2_000;

const hours = (value: number): string => `${value} h`;

function availabilityOfWeek(week: PlanCreationWeek): CreationAvailability {
  const { weeklyHoursLimit, longestWorkoutHours } = week;
  return week.mode === "fixed"
    ? { mode: "fixed", weeklyHoursLimit, longestWorkoutHours, usableWeekdays: week.usableWeekdays }
    : { mode: "flexible", weeklyHoursLimit, longestWorkoutHours };
}

export function draftLimitsIfConfirmed(draft: PlanCreationDraft): DraftLimits | null {
  if (draft.input !== undefined) {
    const { week, limits, overrides } = draft.input;
    return {
      availability: availabilityOfWeek(week),
      rules: limits.rules,
      ftpChoice: overrides.ftp ?? null,
    };
  }
  const answers = (draft.answeredSummaries ?? []).map((summary) => summary.answer);
  const first = <K extends LegacyKey>(key: K): V1Answer<K> | undefined =>
    answers.map((answer) => legacyAnswerOf(key, answer)).find((answer) => answer !== null) ??
    undefined;
  const availability = first("availability");
  const restriction = first("restriction");
  if (availability === undefined || restriction === undefined) return null;
  return {
    ...limitsOfAnswers({
      availability,
      restriction: restriction.restriction,
      commitments: first("commitments")?.commitments ?? { kind: "none" },
    }),
    ftpChoice: first("ftp")?.ftp ?? null,
  };
}

export function draftLimitsOf(draft: PlanCreationDraft): DraftLimits {
  const limits = draftLimitsIfConfirmed(draft);
  if (limits === null) throw new Error("The Plan snapshot is missing confirmed training limits.");
  return limits;
}

const SnapshotInputFtpSchema = z.object({
  input: z.object({ overrides: z.object({ ftp: z.unknown().optional() }) }),
});
const SnapshotAnswersSchema = z.object({
  answeredSummaries: z.array(z.object({ answer: z.unknown() })),
});
const FtpAnswerSchema = z.object({ kind: z.literal("ftp"), ftp: PlanCreationFtpChoiceSchema });

export function snapshotFtpChoiceOf(snapshot: unknown): PlanCreationFtpChoice | null {
  const withInput = SnapshotInputFtpSchema.safeParse(snapshot);
  if (withInput.success) {
    const choice = PlanCreationFtpChoiceSchema.safeParse(withInput.data.input.overrides.ftp);
    return choice.success ? choice.data : null;
  }
  const legacy = SnapshotAnswersSchema.safeParse(snapshot);
  const answer = (legacy.success ? legacy.data.answeredSummaries : []).flatMap((summary) => {
    const parsed = FtpAnswerSchema.safeParse(summary.answer);
    return parsed.success ? [parsed.data] : [];
  })[0];
  return answer?.ftp ?? null;
}

function windowDetail(rule: { readonly start?: string; readonly end?: string }): string {
  const from = rule.start === undefined ? "" : ` from ${formatCivilDate(rule.start)}`;
  const until = rule.end === undefined ? "" : ` until ${formatCivilDate(rule.end)}`;
  return `${from}${until}`;
}

function ruleDetail(rule: CreationLimitRule): string {
  switch (rule.kind) {
    case "time-off":
      return `Off ${formatCivilDate(rule.start)} to ${formatCivilDate(rule.end)}`;
    case "weekday-duration":
      return `${WEEKDAY_NAMES[rule.day - 1]} · at most ${rule.minutes} min`;
    case "weekday-unavailable":
      return `${WEEKDAY_NAMES[rule.day - 1]} · unavailable`;
    case "hard-weekday":
      return `${WEEKDAY_NAMES[rule.day - 1]} · no hard training`;
    case "fixed-ride":
      return `${WEEKDAY_NAMES[rule.day - 1]} · ${rule.effort} group ride of ${rule.minutes} min`;
    case "date-duration":
      return `${formatCivilDate(rule.date)} · at most ${rule.minutes} min`;
    case "no-training":
      return `No training${windowDetail(rule)}`;
    case "no-hard-training":
      return `No hard training${windowDetail(rule)}`;
    case "max-duration":
      return `Maximum Workout duration ${rule.minutes} min${windowDetail(rule)}`;
    default: {
      const unknown: never = rule;
      throw new Error(`Unsupported Athlete Rule: ${JSON.stringify(unknown)}`);
    }
  }
}

function rulesDetail(rules: readonly CreationLimitRule[]): string {
  let detail = "";
  for (const [index, rule] of rules.entries()) {
    const next = [detail, ruleDetail(rule)].filter(Boolean).join("; ");
    const remaining = rules.length - index - 1;
    const suffix = remaining > 0 ? ` · and ${remaining} more` : "";
    if (next.length + suffix.length > RULES_DETAIL_LIMIT)
      return `${detail} · and ${rules.length - index} more`;
    detail = next;
  }
  return detail;
}

const availabilityDetail = (availability: CreationAvailability): string => {
  const limits = `Up to ${hours(availability.weeklyHoursLimit)} a week, longest Workout ${hours(availability.longestWorkoutHours)}`;
  if (availability.mode === "flexible") {
    const poolSize =
      availability.weeklyHoursLimit <= 6 ? 3 : availability.weeklyHoursLimit <= 8 ? 4 : 5;
    return `${limits}, ${poolSize} Workouts in the flexible pool`;
  }
  const weekdays = [...availability.usableWeekdays]
    .sort((left, right) => left - right)
    .map((weekday) => WEEKDAY_NAMES[weekday - 1])
    .join(", ");
  return `${limits}, ${weekdays}`;
};

const restrictionDetail = (restriction: V1Answer<"restriction">["restriction"]): string => {
  if (restriction.kind === "none") return "No training restrictions";
  const end =
    restriction.endDate === undefined ? "" : ` until ${formatCivilDate(restriction.endDate)}`;
  if (restriction.kind === "no-training") return `No training${end}`;
  if (restriction.kind === "no-hard-training") return `No hard training${end}`;
  return `Maximum Workout duration ${hours(restriction.hours)}${end}`;
};

const commitmentsDetail = (commitments: V1Answer<"commitments">["commitments"]): string =>
  commitments.kind === "none"
    ? "No fixed commitments"
    : commitments.rules.length === 0
      ? commitments.text
      : rulesDetail(commitments.rules);

function inputLimitsText(input: PlanCreationInput): string {
  const { rules } = input.limits;
  return [
    availabilityDetail(availabilityOfWeek(input.week)),
    rules.length === 0 ? "Nothing to plan around" : rulesDetail(rules),
  ].join(" · ");
}

export function confirmedLimitsText(draft: PlanCreationDraft): string {
  if (draft.input !== undefined) return inputLimitsText(draft.input);
  return (draft.answeredSummaries ?? [])
    .flatMap(({ answer }) => {
      const availability = legacyAnswerOf("availability", answer);
      if (availability !== null) return [availabilityDetail(availability)];
      const restriction = legacyAnswerOf("restriction", answer);
      if (restriction !== null) return [restrictionDetail(restriction.restriction)];
      const commitments = legacyAnswerOf("commitments", answer);
      return commitments === null ? [] : [commitmentsDetail(commitments.commitments)];
    })
    .join(" · ");
}
