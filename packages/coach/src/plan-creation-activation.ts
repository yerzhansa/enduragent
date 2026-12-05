import type {
  PlanCreationActivateRpcParams,
  PlanCreationCardDraft,
  PlanCreationFocus,
  PlanCreationFtpFacts,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  dateKeyFromText,
  inclusiveCivilDays,
  MIN_FULL_PLAN_DAYS,
  weekdayForDateKey,
  type ActivatePlanCreationInput,
  type PlanCreationCommandStamp,
} from "@enduragent/kernel/planning";

const FOCUS_LABELS: Readonly<Record<PlanCreationFocus, string>> = {
  "raise-ftp": "Raise FTP",
  endurance: "Endurance",
  climbing: "Climbing",
  general: "General fitness",
};

export function planGoalName(draft: PlanCreationCardDraft): string {
  switch (draft.goal.kind) {
    case "event":
      return draft.goal.name;
    case "focus":
      return FOCUS_LABELS[draft.goal.focus];
    case "fitness":
      return "Improve fitness";
  }
}

export function planCreationActivation(input: {
  readonly command: PlanCreationCommandStamp;
  readonly request: PlanCreationActivateRpcParams;
  readonly draft: PlanCreationCardDraft;
  readonly buildContext: {
    readonly today: string;
    readonly firstDay: number;
    readonly ftp: PlanCreationFtpFacts;
  };
  readonly todayDateKey: number;
  readonly newId: () => string;
}): ActivatePlanCreationInput {
  const { command, request, draft } = input;
  const snapshotJson = canonicalJson(draft);
  const name = planGoalName(draft);
  const startDateKey = dateKeyFromText(draft.start);
  const targetDateKey = dateKeyFromText(draft.end);
  const authored = {
    deviceId: command.deviceId,
    hlcPhysicalMs: command.hlcPhysicalMs,
    hlcCounter: command.hlcCounter,
  };
  return {
    command,
    creationId: request.creationId,
    expectedVersion: request.expectedVersion,
    incumbent: request.incumbent,
    activatedAt: input.buildContext.today,
    todayDateKey: input.todayDateKey,
    mirrorJobId: input.newId(),
    revisionId: input.newId(),
    draft: {
      id: input.newId(),
      inputSnapshotJson: canonicalJson({ input: draft.input, ...input.buildContext }),
      inputFingerprint: draft.inputFingerprint,
      outputSnapshotJson: snapshotJson,
      builderId: draft.builderId,
      builderVersion: draft.builderVersion,
      activationFingerprint: draft.outputFingerprint,
    },
    materialize(snapshot, draftRevisionNumber) {
      const planId = input.newId();
      return {
        plan: {
          id: planId,
          originId: null,
          name,
          primaryGoal: name,
          startDateKey,
          targetDateKey,
          status: "active",
          kind:
            inclusiveCivilDays(startDateKey, targetDateKey) >= MIN_FULL_PLAN_DAYS
              ? "full_plan"
              : "short_race_preparation",
          totalWeeks: draft.weeks.length,
          weekStartDay: weekdayForDateKey(startDateKey),
          structureJson: canonicalJson({
            source: "plan-creation",
            creationId: snapshot.id,
            draftRevisionNumber,
            spanKind: draft.spanKind,
            mode: draft.mode,
          }),
          createdAtMs: command.nowMs,
          updatedAtMs: command.nowMs,
          ...authored,
        },
        workouts: draft.weeks.flatMap((week) =>
          week.workouts.flatMap((workout) =>
            workout.date === null
              ? []
              : [
                  {
                    id: input.newId(),
                    planId,
                    dateKey: dateKeyFromText(workout.date),
                    sport: "Ride",
                    name: workout.name,
                    durationS: Math.round(workout.minutes * 60),
                    structureJson: canonicalJson(workout),
                    origin: "coach" as const,
                    ...authored,
                  },
                ],
          ),
        ),
        snapshotJson,
      };
    },
  };
}
