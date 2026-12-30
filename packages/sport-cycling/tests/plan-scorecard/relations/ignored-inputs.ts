import type { Input } from "./input-edits.js";

export interface IgnoredInput {
  readonly input: string;
  readonly edit: string;
  readonly ignoredFor: "every athlete" | "athletes who do not ride regularly";
  readonly effect: "right" | "should matter";
  readonly reason: string;
}

const PERCENT_OF_FTP =
  "The plan states every target as a share of FTP, so the watts change the rides and not the plan.";

const FOCUS_IS_SKIPPED =
  "For an athlete who rides now and then or starts again, the planner uses the same weeks for general and raise-FTP, and almost the same for endurance. Riding regularly helps only in part: for more than half of the regular riders the plans are still less than 0.05 apart.";

const focusPair = (edit: string): IgnoredInput => ({
  input: "goal[focus].focus",
  edit,
  ignoredFor: "athletes who do not ride regularly",
  effect: "should matter",
  reason: FOCUS_IS_SKIPPED,
});

const rightToIgnore = (input: string, edit: string, reason: string): IgnoredInput => ({
  input,
  edit,
  ignoredFor: "every athlete",
  effect: "right",
  reason,
});

const shouldMatter = (input: string, edit: string, reason: string): IgnoredInput => ({
  ...rightToIgnore(input, edit, reason),
  effect: "should matter",
});

export const IGNORED_INPUTS: readonly IgnoredInput[] = [
  focusPair("general to raise-ftp"),
  focusPair("general to endurance"),
  focusPair("raise-ftp to endurance"),
  shouldMatter(
    "week.baseline",
    "starting again instead of occasional",
    "The planner only asks whether the athlete rides regularly, so an athlete who starts again after a break gets the plan of one who rides now and then.",
  ),
  shouldMatter(
    "overrides.maxHardSessionsPerWeek",
    "three instead of two",
    "The planner never plans more than two hard rides a week.",
  ),
  shouldMatter(
    "limits.rules[fixed-ride].day",
    "a second, different group ride on the same weekday",
    "The planner keeps the first group ride of a weekday and drops the second without a word.",
  ),
  rightToIgnore(
    "goal[event].name",
    "another event name",
    "A name says nothing about training. The type of the event is not asked.",
  ),
  rightToIgnore("ftp", "50 W more", PERCENT_OF_FTP),
  rightToIgnore("ftp", "no known FTP", PERCENT_OF_FTP),
  rightToIgnore("overrides.ftp[eftp|typed].watts", "300 W instead of 200 W", PERCENT_OF_FTP),
  rightToIgnore("overrides.ftp.kind", "by feel instead of a typed FTP", PERCENT_OF_FTP),
  rightToIgnore(
    "overrides.ftp.kind",
    "the FTP of the ride service instead of an estimate",
    PERCENT_OF_FTP,
  ),
  rightToIgnore(
    "firstDay",
    "another first day of the week, with a chosen start",
    "The weeks of the plan run from the start that the athlete chose.",
  ),
  rightToIgnore(
    "fingerprintSource",
    "another ride history",
    "It only marks from which answers the plan was made. The priority of the event reaches the planner only here.",
  ),
];

export const isIgnoredFor = ({ ignoredFor }: IgnoredInput, { week }: Input): boolean =>
  ignoredFor === "every athlete" || week.baseline !== "regular";
