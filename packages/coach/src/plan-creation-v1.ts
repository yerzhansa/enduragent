import {
  PlanCreationFtpChoiceSchema,
  PlanCreationLimitRuleSchema,
  PlanCreationWeekSchema,
  type PlanCreationInputGoal,
  type PlanCreationLimits,
  type PlanCreationOverrides,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import { limitsOfAnswers } from "@enduragent/sport-cycling";
import { z } from "zod";

const Weekday = z.number().int().min(1).max(7);
const CivilDate = z.iso.date();
const Ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
const WeeklyHours = z.number().positive().max(168);
const LongestHours = z.number().positive().max(24);

const V1AvailabilitySchema = z.discriminatedUnion("mode", [
  z
    .object({
      kind: z.literal("availability"),
      mode: z.literal("fixed"),
      weeklyHoursLimit: WeeklyHours,
      longestWorkoutHours: LongestHours,
      usableWeekdays: z.array(Weekday).min(1).max(7),
    })
    .strict(),
  z
    .object({
      kind: z.literal("availability"),
      mode: z.literal("flexible"),
      weeklyHoursLimit: WeeklyHours,
      longestWorkoutHours: LongestHours,
    })
    .strict(),
]);
type V1Availability = z.infer<typeof V1AvailabilitySchema>;

const V1RestrictionSchema = z
  .object({
    kind: z.literal("restriction"),
    restriction: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("none") }).strict(),
      z.object({ kind: z.literal("no-training"), endDate: CivilDate.optional() }).strict(),
      z.object({ kind: z.literal("no-hard-training"), endDate: CivilDate.optional() }).strict(),
      z
        .object({
          kind: z.literal("max-duration"),
          hours: LongestHours,
          endDate: CivilDate.optional(),
        })
        .strict(),
    ]),
  })
  .strict();

const V1CommitmentRuleSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("weekday-duration"),
      day: Weekday,
      minutes: z.number().positive().max(1440),
    })
    .strict(),
  z.object({ kind: z.literal("weekday-unavailable"), day: Weekday }).strict(),
  z.object({ kind: z.literal("hard-weekday"), day: Weekday }).strict(),
  z.object({ kind: z.literal("time-off"), start: CivilDate, end: CivilDate }).strict(),
]);

const V1CommitmentsSchema = z
  .object({
    kind: z.literal("commitments"),
    commitments: z.union([
      z.object({ kind: z.literal("none") }).strict(),
      z
        .object({
          kind: z.literal("interpreted"),
          text: z.string().min(1).max(2_000),
          rules: z.array(V1CommitmentRuleSchema),
          status: z.enum(["confirmed", "clarify"]),
        })
        .strict(),
      z
        .object({
          kind: z.literal("authored"),
          text: z.string().min(1).max(2_000),
          acknowledged: z.boolean().optional(),
        })
        .strict()
        .transform((answer) => ({
          kind: "interpreted" as const,
          text: answer.text,
          rules: [],
          status: "clarify" as const,
        })),
    ]),
  })
  .strict();

const V1GoalSchema = z
  .object({
    kind: z.literal("goal"),
    goal: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("event-candidate"), candidateId: Ulid }).strict(),
      z
        .object({
          kind: z.literal("event-manual"),
          name: z.string().min(1).max(512),
          date: CivilDate,
        })
        .strict(),
      z
        .object({ kind: z.literal("fitness"), outcome: z.string().min(1).max(2_000).optional() })
        .strict(),
    ]),
  })
  .strict();

const V1_ANSWER_SCHEMAS = {
  goal: V1GoalSchema,
  "plan-length": z
    .object({
      kind: z.literal("plan-length"),
      weeks: z.union([z.literal(4), z.literal(8), z.literal(12), z.literal(16)]),
    })
    .strict(),
  "schedule-mode": z
    .object({ kind: z.literal("schedule-mode"), mode: z.enum(["fixed", "flexible"]) })
    .strict(),
  availability: V1AvailabilitySchema,
  baseline: z
    .object({
      kind: z.literal("baseline"),
      baseline: z.enum(["regular", "occasional", "starting-again"]),
    })
    .strict(),
  restriction: V1RestrictionSchema,
  commitments: V1CommitmentsSchema,
  ftp: z.object({ kind: z.literal("ftp"), ftp: PlanCreationFtpChoiceSchema }).strict(),
} as const;
type V1Key = keyof typeof V1_ANSWER_SCHEMAS;
export type V1Answer<K extends V1Key> = z.output<(typeof V1_ANSWER_SCHEMAS)[K]>;

export interface V1AnswerRow {
  readonly sequence: number;
  readonly answerKey: string;
  readonly value: unknown;
}

interface V1Parsed<K extends V1Key> {
  readonly sequence: number;
  readonly answer: V1Answer<K>;
}

const StoredV1Schema = z.object({ answer: z.unknown(), source: z.unknown() }).strict();

function v1AnswerOf<K extends V1Key>(key: K, value: unknown): V1Answer<K> | null {
  const stored = StoredV1Schema.safeParse(value);
  const parsed = V1_ANSWER_SCHEMAS[key].safeParse(stored.success ? stored.data.answer : value);
  return parsed.success ? (parsed.data as V1Answer<K>) : null;
}

function answersOf<K extends V1Key>(rows: readonly V1AnswerRow[], key: K): V1Parsed<K>[] {
  return rows.flatMap((row) => {
    if (row.answerKey !== key) return [];
    const answer = v1AnswerOf(key, row.value);
    return answer === null ? [] : [{ sequence: row.sequence, answer }];
  });
}

function runStart<T>(
  answers: readonly { sequence: number; answer: T }[],
  same: (a: T, b: T) => boolean,
) {
  const current = answers.at(-1);
  if (current === undefined) return undefined;
  let sequence = current.sequence;
  for (let index = answers.length - 2; index >= 0; index -= 1) {
    const prior = answers[index];
    if (prior === undefined || !same(prior.answer, current.answer)) break;
    sequence = prior.sequence;
  }
  return { answer: current.answer, sequence };
}

const halfHours = (hours: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(hours * 2) / 2));

function goalOf(rows: readonly V1AnswerRow[]): PlanCreationInputGoal | null {
  const goals = answersOf(rows, "goal");
  const run = runStart(
    goals,
    (a, b) => (a.goal.kind === "fitness") === (b.goal.kind === "fitness"),
  );
  if (run === undefined) return null;
  const { goal } = run.answer;
  if (goal.kind !== "fitness") return goal;
  const length = answersOf(rows, "plan-length")
    .filter((answer) => answer.sequence > run.sequence)
    .at(-1);
  return { kind: "focus", focus: "general", weeks: length?.answer.weeks ?? 8 };
}

function weekOf(rows: readonly V1AnswerRow[]): PlanCreationWeek | null {
  const mode = runStart(answersOf(rows, "schedule-mode"), (a, b) => a.mode === b.mode);
  const availability = answersOf(rows, "availability")
    .filter(
      (answer) =>
        mode !== undefined &&
        answer.answer.mode === mode.answer.mode &&
        answer.sequence > mode.sequence,
    )
    .at(-1)?.answer;
  const baseline = answersOf(rows, "baseline").at(-1)?.answer.baseline;
  if (availability === undefined || baseline === undefined) return null;
  const weeklyHoursLimit = halfHours(availability.weeklyHoursLimit, 1, 30);
  const shared = {
    weeklyHoursLimit,
    longestWorkoutHours: halfHours(
      availability.longestWorkoutHours,
      1,
      Math.min(8, weeklyHoursLimit),
    ),
    baseline,
    source: { kind: "athlete" },
  };
  const week = PlanCreationWeekSchema.safeParse(
    availability.mode === "fixed"
      ? {
          mode: "fixed",
          usableWeekdays: [...new Set(availability.usableWeekdays)].sort((a, b) => a - b),
          ...shared,
        }
      : { mode: "flexible", ...shared },
  );
  return week.success ? week.data : null;
}

function limitsOf(rows: readonly V1AnswerRow[]): PlanCreationLimits | null {
  const restriction = answersOf(rows, "restriction").at(-1)?.answer.restriction;
  const commitments = answersOf(rows, "commitments").at(-1)?.answer.commitments;
  const availability: V1Availability | undefined = answersOf(rows, "availability").at(-1)?.answer;
  if ((restriction === undefined && commitments === undefined) || availability === undefined)
    return null;
  const { rules } = limitsOfAnswers({
    availability,
    restriction: restriction ?? { kind: "none" },
    commitments: commitments ?? { kind: "none" },
  });
  return {
    rules: rules.slice(0, 32).flatMap((rule) => {
      const parsed = PlanCreationLimitRuleSchema.safeParse(
        "minutes" in rule ? { ...rule, minutes: Math.max(1, Math.round(rule.minutes)) } : rule,
      );
      return parsed.success ? [parsed.data] : [];
    }),
  };
}

export interface V1Inputs {
  readonly goal: PlanCreationInputGoal | null;
  readonly week: PlanCreationWeek | null;
  readonly limits: PlanCreationLimits | null;
  readonly overrides: PlanCreationOverrides;
}

export function v1InputsOf(rows: readonly V1AnswerRow[]): V1Inputs {
  const ftp = answersOf(rows, "ftp").at(-1)?.answer.ftp;
  return {
    goal: goalOf(rows),
    week: weekOf(rows),
    limits: limitsOf(rows),
    overrides: ftp === undefined ? {} : { ftp },
  };
}

export function legacyAnswerOf<K extends "availability" | "restriction" | "commitments" | "ftp">(
  key: K,
  value: unknown,
): V1Answer<K> | null {
  return v1AnswerOf(key, value);
}
