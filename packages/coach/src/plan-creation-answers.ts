import { formatCivilDate } from "@enduragent/coach-contract";
import {
  CommitmentCheckResultSchema,
  PlanCreationPendingCheckSchema,
  PlanCreationCardModelSchema,
  PlanCreationDraftSchema,
  type PlanCreationAnswerInput,
  type PlanCreationAnswer,
  type PlanCreationCommitmentRule,
  type PlanCreationPendingCommitment,
  type PlanCreationAnswerSummary,
  type PlanCreationCardModel,
  type PlanCreationDraft,
  type PlanCreationGoal,
  type PlanCreationOpenQuestion,
} from "@enduragent/coach-contract";
import {
  ftpTestPlacement,
  type CreationDraftInput,
  type FtpTestPlacement,
} from "@enduragent/sport-cycling";
import {
  ftpQuestion,
  resolveFtpAnswer,
  validFtpChoice,
  type FtpFacts,
} from "./plan-creation-ftp.js";
import {
  goalEventDate,
  startTimingDetail,
  startTimingQuestion,
  validStartTiming,
} from "./plan-creation-start.js";
import {
  corrupt,
  readPlanCreationAnswers,
  resolvePlanCreationAnswerFlow,
  type PlanCreationAnswerFlow,
  type PlanCreationAnswerKey,
  type StoredPlanCreationAnswer,
} from "./plan-creation-answer-flow.js";
import { canonicalJson } from "@enduragent/kernel/archive";
import { PlanningPendingCheckSchema, type PlanCreationSnapshot } from "@enduragent/kernel/planning";

export interface PlanCreationBaselineEvidence {
  readonly baseline: "regular" | "occasional" | "starting-again";
  readonly label: string;
}

export interface PlanCreationFlowContext {
  readonly today: string;
  readonly ftp?: FtpFacts;
}

export interface PlanCreationProjectionContext extends PlanCreationFlowContext {
  readonly calendarWindow?: PlanCreationCardModel["calendarWindow"];
  readonly draftTestDate?: string;
}

export function ftpTestDate(draft: {
  readonly weeks: readonly {
    readonly workouts: readonly { kind: string; date: string | null }[];
  }[];
}): string | undefined {
  return (
    draft.weeks.flatMap((week) => week.workouts).find((workout) => workout.kind === "ftp-test")
      ?.date ?? undefined
  );
}

const placedDate = (placement: FtpTestPlacement): string | null =>
  placement.kind === "placed" ? placement.date : null;

export function validateCommitmentInterpretation(value: unknown) {
  return CommitmentCheckResultSchema.parse(value);
}

export function pendingPlanCreationCheck(snapshot: PlanCreationSnapshot) {
  if (snapshot.pendingCheckJson == null) return null;
  const stored = PlanningPendingCheckSchema.parse(JSON.parse(snapshot.pendingCheckJson));
  return PlanCreationPendingCheckSchema.parse(JSON.parse(stored.checkJson));
}

export function pendingPlanCreationCommitment(
  snapshot: PlanCreationSnapshot,
): PlanCreationPendingCommitment | null {
  const latest = readPlanCreationAnswers(snapshot)
    .filter(({ answer }) => answer.kind === "commitments")
    .at(-1)?.answer;
  if (
    latest?.kind !== "commitments" ||
    latest.commitments.kind !== "interpreted" ||
    latest.commitments.status === "confirmed"
  )
    return null;
  return {
    text: latest.commitments.text,
    rules: [],
    status: "clarify",
    unparsed: [latest.commitments.text],
  };
}

export const confirmedCommitments = (
  snapshot: PlanCreationSnapshot,
): Extract<PlanCreationAnswer, { kind: "commitments" }> => {
  for (const { answer } of [...readPlanCreationAnswers(snapshot)].reverse()) {
    if (
      answer.kind === "commitments" &&
      (answer.commitments.kind === "none" || answer.commitments.status === "confirmed")
    )
      return answer;
  }
  return { kind: "commitments", commitments: { kind: "none" } };
};

export function resolvePlanCreationAnswer(
  snapshot: PlanCreationSnapshot,
  answer: PlanCreationAnswerInput,
): PlanCreationAnswer | null {
  if (answer.kind === "commitments-cancel") {
    return pendingPlanCreationCommitment(snapshot) === null ? null : confirmedCommitments(snapshot);
  }
  if (answer.kind === "commitments-confirm") {
    const pending = pendingPlanCreationCommitment(snapshot);
    return pending?.status !== "confirm"
      ? null
      : {
          kind: "commitments",
          commitments: {
            kind: "interpreted",
            text: pending.text,
            rules: pending.rules,
            status: "confirmed",
          },
        };
  }
  if (
    answer.kind === "check-submit" ||
    answer.kind === "check-action" ||
    answer.kind === "commitments-interpret" ||
    (answer.kind === "commitments" && answer.commitments.kind === "interpreted")
  )
    return null;

  return answer.kind === "commitments"
    ? { kind: "commitments", commitments: { kind: "none" } }
    : answer;
}

const commitmentRuleDetail = (rule: PlanCreationCommitmentRule): string => {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  if (rule.kind === "time-off") {
    return `Off ${formatCivilDate(rule.start)} to ${formatCivilDate(rule.end)}`;
  }
  const day = days[rule.day - 1];
  if (rule.kind === "weekday-duration") return `${day} · at most ${rule.minutes} min`;
  if (rule.kind === "weekday-unavailable") return `${day} · unavailable`;
  return `${day} · no hard training`;
};

const commitmentRulesDetail = (rules: readonly PlanCreationCommitmentRule[]): string => {
  let detail = "";
  for (const [index, rule] of rules.entries()) {
    const next = [detail, commitmentRuleDetail(rule)].filter(Boolean).join("; ");
    const remaining = rules.length - index - 1;
    const suffix = remaining > 0 ? ` · and ${remaining} more` : "";
    if (next.length + suffix.length > 2_000) return `${detail} · and ${rules.length - index} more`;
    detail = next;
  }
  return detail;
};

const required = (
  flow: PlanCreationAnswerFlow,
  key: PlanCreationAnswerKey,
): StoredPlanCreationAnswer => flow.valid.get(key) ?? corrupt();

const requireGoal = (flow: PlanCreationAnswerFlow): PlanCreationGoal => {
  const answer = required(flow, "goal").answer;
  return answer.kind === "goal" ? answer.goal : corrupt();
};

const eventDateOf = (snapshot: PlanCreationSnapshot, flow: PlanCreationAnswerFlow) =>
  goalEventDate(requireGoal(flow), snapshot.seed?.eventCandidates ?? []);

const hours = (value: number): string => `${value} h`;

const baselineDetail = (baseline: "regular" | "occasional" | "starting-again"): string => {
  if (baseline === "regular") return "Regular";
  if (baseline === "occasional") return "Occasional";
  return "Starting again";
};

function goalDetail(snapshot: PlanCreationSnapshot, goal: PlanCreationGoal): string {
  if (goal.kind === "fitness") {
    return goal.outcome ?? "Build fitness for a fixed number of weeks.";
  }
  if (goal.kind === "event-manual") return `${goal.name} · ${formatCivilDate(goal.date)}`;
  const candidate = snapshot.seed?.eventCandidates.find(
    (item) => item.candidateId === goal.candidateId,
  );
  if (candidate === undefined) return corrupt();
  return `${candidate.name} · ${formatCivilDate(candidate.date)} · ${candidate.sourceLabel}`;
}

const successDetail = (answer: Extract<PlanCreationAnswer, { kind: "success" }>): string => {
  if (answer.success.kind === "authored") return answer.success.text;
  if (answer.success.kind === "fitness-choice") {
    if (answer.success.choice === "train-consistently") return "Train consistently";
    if (answer.success.choice === "climb-stronger") return "Climb stronger";
    return "Ride farther comfortably";
  }
  if (answer.success.choice === "finish-comfortably") return "Finish comfortably";
  if (answer.success.choice === "finish-fast") return "Finish fast";
  return "Race for a result";
};

export const availabilityDetail = (
  answer: Extract<PlanCreationAnswer, { kind: "availability" }>,
): string => {
  const limits = `Up to ${hours(answer.weeklyHoursLimit)} a week, longest Workout ${hours(answer.longestWorkoutHours)}`;
  if (answer.mode === "flexible") {
    const poolSize = answer.weeklyHoursLimit <= 6 ? 3 : answer.weeklyHoursLimit <= 8 ? 4 : 5;
    return `${limits}, ${poolSize} Workouts in the flexible pool`;
  }
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const weekdays = [...answer.usableWeekdays]
    .sort((left, right) => left - right)
    .map((weekday) => names[weekday - 1])
    .join(", ");
  return `${limits}, ${weekdays}`;
};

export const restrictionDetail = (
  restriction: Extract<PlanCreationAnswer, { kind: "restriction" }>["restriction"],
): string => {
  if (restriction.kind === "none") return "No training restrictions";
  const end =
    restriction.endDate === undefined ? "" : ` until ${formatCivilDate(restriction.endDate)}`;
  if (restriction.kind === "no-training") return `No training${end}`;
  if (restriction.kind === "no-hard-training") return `No hard training${end}`;
  return `Maximum Workout duration ${hours(restriction.hours)}${end}`;
};

export const commitmentsDetail = (
  commitments: Extract<PlanCreationAnswer, { kind: "commitments" }>["commitments"],
): string =>
  commitments.kind === "none"
    ? "No fixed commitments"
    : commitments.rules.length === 0
      ? commitments.text
      : commitmentRulesDetail(commitments.rules);

function answerSummary(
  snapshot: PlanCreationSnapshot,
  flow: PlanCreationAnswerFlow,
  context: PlanCreationProjectionContext,
  stored: StoredPlanCreationAnswer,
): PlanCreationAnswerSummary {
  const answer = stored.answer;
  const question = questionForKey(snapshot, flow, context, answer.kind);
  const shared = { answerKey: answer.kind, question, answer, source: stored.source };
  switch (answer.kind) {
    case "goal":
      return { ...shared, title: "Main Goal", detail: goalDetail(snapshot, answer.goal) };
    case "success":
      return { ...shared, title: "Success", detail: successDetail(answer) };
    case "plan-length":
      return { ...shared, title: "Plan length", detail: `${answer.weeks} weeks` };
    case "start-timing":
      return {
        ...shared,
        title: "Start timing",
        detail: startTimingDetail(
          answer.timing,
          context.today,
          earlierDraftAnswers(snapshot, flow),
          eventDateOf(snapshot, flow),
        ),
      };
    case "schedule-mode":
      return {
        ...shared,
        title: "Schedule mode",
        detail: answer.mode === "fixed" ? "Fixed Schedule" : "Flexible Schedule",
      };
    case "availability":
      return { ...shared, title: "Availability", detail: availabilityDetail(answer) };
    case "commitments":
      return {
        ...shared,
        title: "Commitments",
        detail: commitmentsDetail(answer.commitments),
      };
    case "baseline":
      return {
        ...shared,
        title: "Recent training",
        detail: baselineDetail(answer.baseline),
      };
    case "restriction":
      return {
        ...shared,
        title: "Training Restriction",
        detail: restrictionDetail(answer.restriction),
      };
    case "ftp":
      return {
        ...shared,
        title: "FTP",
        detail:
          resolveFtpAnswer(
            answer.ftp,
            context.ftp ?? corrupt(),
            context.draftTestDate ?? placedDate(testPlacement(snapshot, flow, context.today)),
          )?.detail ?? corrupt(),
      };
  }
}

function questionForKey(
  snapshot: PlanCreationSnapshot,
  flow: PlanCreationAnswerFlow,
  context: PlanCreationProjectionContext,
  key: PlanCreationAnswerKey,
): PlanCreationOpenQuestion {
  const step = { current: flow.order.indexOf(key) + 1, total: flow.total };
  switch (key) {
    case "goal":
      return {
        kind: "goal-question",
        step,
        prompt: "What do you want this Plan to prepare you for?",
        candidates: [...(snapshot.seed?.eventCandidates ?? [])],
        eventNotListedOption: {
          label: "Event not listed",
          detail: "Tell me the event name and its exact date.",
          placeholder: "Event name",
          nameLabel: "Event name",
          dateLabel: "Event date",
        },
        fitnessOption: {
          label: "Improve without an event",
          detail: "Build fitness for a fixed number of weeks.",
        },
      };
    case "success":
      return requireGoal(flow).kind === "fitness"
        ? {
            kind: "success-question",
            step,
            prompt: "What would success mean for this Fitness Goal?",
            input: {
              kind: "fitness-choice",
              options: [
                {
                  choice: "train-consistently",
                  label: "Train consistently",
                  detail: "Complete most planned weeks without forcing missed Workouts back in.",
                },
                {
                  choice: "climb-stronger",
                  label: "Climb stronger",
                  detail: "Hold a steadier effort on longer climbs.",
                },
                {
                  choice: "ride-farther",
                  label: "Ride farther comfortably",
                  detail: "Finish longer rides with stable energy and form.",
                },
              ],
              authored: {
                label: "Something else",
                detail: "Answer in your own words.",
                editorLabel: "Describe what success looks like at the end of this Plan.",
              },
              placeholder: "Describe what success would look like",
            },
          }
        : {
            kind: "success-question",
            step,
            prompt: "What would success mean for this Event Goal?",
            input: {
              kind: "event-finish",
              options: [
                {
                  choice: "finish-comfortably",
                  label: "Finish comfortably",
                  detail: "Complete the event with enough left to enjoy the final hour.",
                },
                {
                  choice: "finish-fast",
                  label: "Finish fast",
                  detail: "Hold a strong pace and finish the final climbs well.",
                },
                {
                  choice: "race-for-result",
                  label: "Race for a result",
                  detail: "Prepare for the strongest result your current training supports.",
                },
              ],
              authored: {
                label: "Something else",
                detail: "Answer in your own words.",
                editorLabel: "Describe what a successful event would feel like.",
                placeholder: "Describe what success would look like",
              },
            },
          };
    case "plan-length":
      return {
        kind: "plan-length-question",
        step,
        prompt: "How long should this Fitness Plan be?",
        options: [
          { weeks: 4, label: "4 weeks" },
          { weeks: 8, label: "8 weeks" },
          { weeks: 12, label: "12 weeks" },
          { weeks: 16, label: "16 weeks" },
        ],
      };
    case "start-timing":
      return startTimingQuestion(step, context.today, eventDateOf(snapshot, flow));
    case "schedule-mode":
      return {
        kind: "schedule-mode-question",
        step,
        prompt: "How should Workouts fit into your week?",
        options: [
          {
            mode: "fixed",
            label: "Same days every week",
            detail: "Workouts land on the days you pick.",
          },
          {
            mode: "flexible",
            label: "My week varies",
            detail: "Pick from a weekly pool when you ride.",
          },
        ],
      };
    case "availability": {
      const scheduleMode = required(flow, "schedule-mode").answer;
      if (scheduleMode.kind !== "schedule-mode") return corrupt();
      return {
        kind: "availability-question",
        step,
        prompt: "How much training fits in a usual week?",
        mode: scheduleMode.mode,
        weeklyHoursOptions: [
          {
            id: "hours-6",
            weeklyHoursLimit: 6,
            label: "5–6 hours",
          },
          {
            id: "hours-8",
            weeklyHoursLimit: 8,
            label: "7–8 hours",
          },
          {
            id: "hours-10",
            weeklyHoursLimit: 10,
            label: "9–10 hours",
          },
        ],
        longestWorkoutLabel: "Longest ride in hours",
        weekdayOptions: [
          { weekday: 1, label: "Mon" },
          { weekday: 2, label: "Tue" },
          { weekday: 3, label: "Wed" },
          { weekday: 4, label: "Thu" },
          { weekday: 5, label: "Fri" },
          { weekday: 6, label: "Sat" },
          { weekday: 7, label: "Sun" },
        ],
        ...(scheduleMode.mode === "flexible"
          ? {
              derivedPoolNote:
                "Your weekly limit sets 3 Workouts up to 6 h, 4 up to 8 h, or 5 above 8 h.",
            }
          : {}),
      };
    }
    case "commitments":
      return {
        kind: "commitments-question",
        step,
        prompt: "Any fixed commitments or time off?",
        noneOption: {
          label: "No fixed commitments",
        },
        authoredOption: {
          label: "Add commitments or time off",
          detail: "Review the exact interpreted limits.",
          editorLabel: "Commitments or time off",
          placeholder: "Add only the scheduling details this Plan should account for",
        },
      };
    case "baseline":
      return {
        kind: "baseline-question",
        step,
        prompt: "What best describes your recent training?",
        options: [
          {
            baseline: "regular",
            label: "Regular",
            detail: "I have been training consistently.",
          },
          {
            baseline: "occasional",
            label: "Occasional",
            detail: "I have trained some weeks but not consistently.",
          },
          {
            baseline: "starting-again",
            label: "Starting again",
            detail: "I need a conservative return to regular training.",
          },
        ],
      };
    case "restriction":
      return {
        kind: "restriction-question",
        step,
        prompt: "Does anything need to limit training right now?",
        options: [
          {
            kind: "none",
            label: "No training restrictions",
          },
          {
            kind: "no-training",
            label: "No training for now",
            detail: "Keep all Workouts out until the restriction changes.",
          },
          {
            kind: "no-hard-training",
            label: "No hard training for now",
            detail: "Keep intensity out until the restriction changes.",
          },
          {
            kind: "max-duration",
            label: "I have a duration limit",
            detail: "Set the longest Workout the Plan may use.",
          },
        ],
      };
    case "ftp": {
      const restriction = required(flow, "restriction").answer;
      return ftpQuestion({
        step,
        facts: context.ftp ?? corrupt(),
        placement: testPlacement(snapshot, flow, context.today),
        restriction: restriction.kind === "restriction" ? restriction.restriction : corrupt(),
      });
    }
  }
}

export function projectPlanCreationAnswerSummaries(
  snapshot: PlanCreationSnapshot,
  flow: PlanCreationAnswerFlow,
  context: PlanCreationProjectionContext,
): PlanCreationAnswerSummary[] {
  return flow.order.flatMap((key) => {
    const stored = flow.valid.get(key);
    return stored === undefined ? [] : [answerSummary(snapshot, flow, context, stored)];
  });
}

export function isPlanCreationDraftCurrent(
  snapshot: PlanCreationSnapshot,
  context: PlanCreationFlowContext,
  inputVersion = snapshot.currentDraft?.inputVersion,
): boolean {
  if (inputVersion === undefined) return false;
  if (inputVersion + 1 === snapshot.version)
    return resolvePlanCreationFlow(snapshot, context).next === null;
  const original = resolvePlanCreationDraftAnswers(
    {
      ...snapshot,
      answers: snapshot.answers.filter((answer) => answer.creationVersion <= inputVersion),
    },
    context,
  );
  const current = resolvePlanCreationDraftAnswers(snapshot, context);
  return (
    original !== null && current !== null && canonicalJson(original) === canonicalJson(current)
  );
}

export function resolveDraftFtpSummary(
  snapshot: PlanCreationSnapshot,
  context: PlanCreationFlowContext,
  draft: PlanCreationDraft,
): PlanCreationDraft {
  const flow = resolvePlanCreationFlow(snapshot, context);
  const stored = flow.valid.get("ftp");
  if (stored === undefined) return draft;
  const ftp = answerSummary(
    snapshot,
    flow,
    { ...context, draftTestDate: ftpTestDate(draft) },
    stored,
  );
  return {
    ...draft,
    answeredSummaries: draft.answeredSummaries.map((summary) =>
      summary.answerKey === "ftp" ? ftp : summary,
    ),
  };
}

export function projectPlanCreationCard(
  snapshot: PlanCreationSnapshot,
  context: PlanCreationProjectionContext,
): PlanCreationCardModel {
  if (snapshot.status !== "in-progress" && snapshot.status !== "review") return corrupt();
  const flow = resolvePlanCreationFlow(snapshot, context);
  const question = flow.next === null ? null : questionForKey(snapshot, flow, context, flow.next);
  const pendingCheck = pendingPlanCreationCheck(snapshot);
  const draft =
    snapshot.currentDraft === null
      ? null
      : PlanCreationDraftSchema.parse(JSON.parse(snapshot.currentDraft.outputSnapshotJson));
  const current = draft !== null && isPlanCreationDraftCurrent(snapshot, context);
  const summaries = projectPlanCreationAnswerSummaries(snapshot, flow, {
    ...context,
    ...(current ? { draftTestDate: ftpTestDate(draft) } : {}),
  });
  return PlanCreationCardModelSchema.parse({
    creationId: snapshot.id,
    version: snapshot.version,
    status: snapshot.status,
    draft: current ? resolveDraftFtpSummary(snapshot, context, draft) : draft,
    draftStale: draft !== null && !current,
    calendarWindow: context.calendarWindow ?? null,
    pendingCommitment: pendingPlanCreationCommitment(snapshot),
    pendingCheck,
    readiness: question === null && pendingCheck === null ? "ready" : "incomplete",
    answeredSummaries: summaries,
    openQuestion: question,
  });
}

export function validPlanCreationAnswer(
  snapshot: PlanCreationSnapshot,
  flow: PlanCreationAnswerFlow,
  answer: PlanCreationAnswer,
  today: string,
  ftp?: FtpFacts,
): boolean {
  if (answer.kind === "ftp") {
    return (
      ftp !== undefined && validFtpChoice(answer.ftp, ftp, testPlacement(snapshot, flow, today))
    );
  }
  if (answer.kind === "commitments") {
    return answer.commitments.kind === "none" || answer.commitments.rules.length <= 20;
  }
  if (answer.kind === "goal") {
    const candidateId = answer.goal.kind === "event-candidate" ? answer.goal.candidateId : null;
    return (
      candidateId === null ||
      snapshot.seed?.eventCandidates.some((candidate) => candidate.candidateId === candidateId) ===
        true
    );
  }
  if (answer.kind === "success") {
    const goal = requireGoal(flow);
    return goal.kind === "fitness"
      ? answer.success.kind === "fitness-choice" || answer.success.kind === "authored"
      : answer.success.kind === "event-finish" || answer.success.kind === "authored";
  }
  if (answer.kind === "plan-length") return requireGoal(flow).kind === "fitness";
  if (answer.kind === "start-timing") {
    return validStartTiming(answer.timing, today, eventDateOf(snapshot, flow));
  }
  if (answer.kind === "availability") {
    const scheduleMode = flow.valid.get("schedule-mode")?.answer;
    return scheduleMode?.kind === "schedule-mode" && answer.mode === scheduleMode.mode;
  }
  if (answer.kind === "restriction") {
    return answer.restriction.kind === "none" || answer.restriction.endDate === undefined
      ? true
      : answer.restriction.endDate >= today;
  }
  return true;
}

export function resolvePlanCreationFlow(
  snapshot: PlanCreationSnapshot,
  context: PlanCreationFlowContext,
): PlanCreationAnswerFlow {
  const flow = resolvePlanCreationAnswerFlow(snapshot, context.ftp);
  const stored = flow.valid.get("ftp");
  if (stored?.answer.kind !== "ftp") return flow;
  const resolved = resolveFtpAnswer(
    stored.answer.ftp,
    context.ftp ?? corrupt(),
    stored.answer.ftp.kind === "test-first"
      ? placedDate(testPlacement(snapshot, flow, context.today))
      : null,
  );
  const valid = new Map(flow.valid);
  if (resolved === null) {
    valid.delete("ftp");
    return { ...flow, valid, next: flow.next ?? "ftp" };
  }
  valid.set("ftp", { ...stored, answer: { kind: "ftp", ftp: resolved.choice } });
  return { ...flow, valid };
}

function testPlacement(
  snapshot: PlanCreationSnapshot,
  flow: PlanCreationAnswerFlow,
  today: string,
): FtpTestPlacement {
  const answers = earlierDraftAnswers(snapshot, flow);
  return answers === null
    ? { kind: "none", reason: "no-time" }
    : ftpTestPlacement({ answers, today, ftp: null });
}

export function resolvePlanCreationDraftAnswers(
  snapshot: PlanCreationSnapshot,
  context: PlanCreationFlowContext,
): CreationDraftInput["answers"] | null {
  const flow = resolvePlanCreationFlow(snapshot, context);
  if (flow.next !== null) return null;
  const answers = earlierDraftAnswers(snapshot, flow);
  const ftp = flow.valid.get("ftp")?.answer;
  if (answers === null) return corrupt();
  return ftp?.kind === "ftp" ? { ...answers, ftp: ftp.ftp } : answers;
}

function earlierDraftAnswers(
  snapshot: PlanCreationSnapshot,
  flow: PlanCreationAnswerFlow,
): CreationDraftInput["answers"] | null {
  if (flow.next !== null && flow.next !== "ftp") return null;
  const goalAnswer = flow.valid.get("goal")?.answer;
  const length = flow.valid.get("plan-length")?.answer;
  const availability = flow.valid.get("availability")?.answer;
  const startTiming = flow.valid.get("start-timing")?.answer;
  const commitments = confirmedCommitments(snapshot);
  const baseline = flow.valid.get("baseline")?.answer;
  const success = flow.valid.get("success")?.answer;
  const restriction = flow.valid.get("restriction")?.answer;
  if (
    goalAnswer?.kind !== "goal" ||
    availability?.kind !== "availability" ||
    startTiming?.kind !== "start-timing" ||
    commitments?.kind !== "commitments" ||
    baseline?.kind !== "baseline" ||
    success?.kind !== "success" ||
    restriction?.kind !== "restriction"
  )
    return corrupt();
  const goal = goalAnswer.goal;
  const normalizedGoal = (): CreationDraftInput["answers"]["goal"] => {
    if (goal.kind === "fitness") {
      if (length?.kind !== "plan-length") return corrupt();
      return { ...goal, weeks: length.weeks };
    }
    if (goal.kind === "event-manual") return { kind: "event", name: goal.name, date: goal.date };
    const candidate = snapshot.seed?.eventCandidates.find(
      (value) => value.candidateId === goal.candidateId,
    );
    return candidate === undefined
      ? corrupt()
      : { kind: "event", name: candidate.name, date: candidate.date };
  };
  const { kind: _kind, ...schedule } = availability;
  return {
    goal: normalizedGoal(),
    availability: schedule,
    startTiming: startTiming.timing,
    commitments: commitments.commitments,
    baseline: baseline.baseline,
    success: success.success,
    restriction: restriction.restriction,
  };
}
