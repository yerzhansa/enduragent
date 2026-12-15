import {
  PlanChangeModelSchema,
  PlanChangeIntentSchema,
  PlanCloseRpcParamsSchema,
  PlanChangeFtpSourcesSchema,
  PlanChangeEventSourceSchema,
  PlanChangeApplyRpcParamsSchema,
  PlanChangeApplyResultSchema,
  PlanChangePreviewRpcParamsSchema,
  PlanCreationDraftSchema,
  type PlanChangeOperations,
  type PlanChangePreviewResult,
} from "@enduragent/coach-contract";
import { readAppliedIntent } from "./plan-change-applied-intent.js";
import { materializePlanChange } from "./plan-change-materialize.js";
import { readCompletedWorkoutIds } from "./plan-change-undo.js";
import { dayChanged, restoresPlan } from "./plan-change-today.js";
import { canonicalJson } from "@enduragent/kernel/archive";
import { dateKeyFromText } from "@enduragent/kernel/planning";
import { planChangeRaceWindow, readCyclingPlanFtpCandidates } from "@enduragent/sport-cycling";
import { z } from "zod";
import { admitKeptEdits, type ReproposeRequest } from "./plan-change-kept-edits.js";

import {
  createPlanChangePreview,
  projectTodayChoice,
  choiceRejection,
  readClosedPlanOccupiesToday,
  type PlanChangePreviewInput,
} from "./plan-change-preview.js";

const FTP_LIVES_IN_INTERVALS =
  "The FTP is set in intervals.icu now, so this Change can no longer be applied.";

function invalidEventExplanation(issues: readonly z.core.$ZodIssue[]): string {
  const paths = issues.flatMap((issue) =>
    issue.code === "invalid_union"
      ? issue.errors.flatMap((errors) => errors.flatMap((error) => error.path))
      : issue.path,
  );
  if (paths.includes("role")) return "Choose Important or Training.";
  if (paths.includes("eventId")) return "Choose a Supporting Event already accepted in this Plan.";
  return "Enter the event name and exact date.";
}

export interface PlanChangeHost extends PlanChangeOperations {
  repropose(request: ReproposeRequest): Promise<PlanChangePreviewResult>;
}

export function createPlanChangeOperations(
  input: PlanChangePreviewInput & {
    logger: { warn(event: string): void };
  },
): PlanChangeHost {
  const { repository, stamp, admit, previewIntent } = createPlanChangePreview(input);
  const timezone = input.timezone ?? (() => "UTC");
  return {
    async repropose(request) {
      return previewIntent({
        ...request,
        command: await stamp({ commandId: input.identity.newUlid() }),
      });
    },
    async "plan_change.preview"(request) {
      const parsed = PlanChangePreviewRpcParamsSchema.safeParse(request);
      if (!parsed.success) {
        PlanCloseRpcParamsSchema.parse({
          commandId: request.commandId,
          planId: request.planId,
          expectedVersion: request.expectedVersion,
        });
        const rawIntent = (request as { readonly intent?: { readonly kind?: unknown } }).intent;
        const checkedIntent = PlanChangeIntentSchema.safeParse(rawIntent);
        if (rawIntent !== undefined && !checkedIntent.success)
          return {
            status: "rejected",
            reason: "invalid-intent",
            ...(rawIntent.kind === "supporting-event"
              ? { explanation: invalidEventExplanation(checkedIntent.error.issues) }
              : {}),
          };
        throw parsed.error;
      }
      const command = await stamp(parsed.data);
      return previewIntent({ ...parsed.data, command });
    },
    async "plan_change.apply"(request) {
      const parsed = PlanChangeApplyRpcParamsSchema.parse(request);
      const command = await stamp(parsed);
      const result = await repository.apply({
        admit,
        async admitChange(
          store,
          { snapshotJson, afterSnapshotJson, diff, todayDateKey, intent: rawIntent, premises },
        ) {
          const draft = PlanCreationDraftSchema.parse(JSON.parse(afterSnapshotJson));
          const parsedIntent = PlanChangeModelSchema.shape.intent.safeParse(rawIntent);
          const intent = parsedIntent.success ? parsedIntent.data : null;
          if (intent?.kind === "ftp")
            return { status: "rejected", reason: "not-eligible", message: FTP_LIVES_IN_INTERVALS };
          const eventPremise = premises.find((premise) => premise.id === "event-source");
          if (eventPremise !== undefined) {
            const source = PlanChangeEventSourceSchema.parse(eventPremise.value);
            const current = (await input.eventSources.read()).find(
              (candidate) => candidate.providerId === source.providerId,
            );
            if (current?.sourceRevision !== source.sourceRevision) return "event-source-changed";
          }
          const changedDay = intent === null ? null : dayChanged(intent, premises, todayDateKey);
          if (changedDay !== null) return changedDay;
          if (intent?.kind === "choose-workout") {
            const message = choiceRejection(
              projectTodayChoice(
                PlanCreationDraftSchema.parse(JSON.parse(snapshotJson)),
                todayDateKey,
                await readClosedPlanOccupiesToday(store, todayDateKey),
                await readCompletedWorkoutIds(store, parsed.planId),
                timezone(),
              ),
              intent.workoutId,
            );
            if (message !== null) return { status: "rejected", reason: "not-eligible", message };
          }
          const ftpPremise = premises.find((premise) => premise.id === "ftp-sources");
          if (ftpPremise !== undefined) {
            const sources = PlanChangeFtpSourcesSchema.parse(ftpPremise.value);
            const current = await readCyclingPlanFtpCandidates(input.ftp);
            if (canonicalJson(sources.candidates) !== canonicalJson(current))
              return "ftp-sources-changed";
          }
          const original =
            intent?.kind === "inverse"
              ? await readAppliedIntent(store, parsed.planId, intent.changeId)
              : null;
          if (original?.kind === "ftp") return null;
          const workouts = PlanChangeModelSchema.shape.diff.parse(diff);
          if (
            !restoresPlan(intent) &&
            planChangeRaceWindow({ goal: draft.goal, diff: workouts, todayDateKey }) !== null
          )
            return "race-window";
          const changesEvents =
            intent?.kind === "supporting-event" || original?.kind === "supporting-event";
          if (
            changesEvents &&
            workouts.some(
              ({ after }) => after?.date != null && dateKeyFromText(after.date) < todayDateKey,
            )
          )
            return "stale-version";
          if (!(await admitKeptEdits(store, parsed.planId, { intent: rawIntent, diff, premises })))
            return "stale-version";
          return {
            mutablePinnedWorkoutIds: workouts.flatMap(({ before }) =>
              before?.kind === "ftp-test" ||
              (changesEvents && before?.kind === "event" && before.supportingEventId !== undefined)
                ? [before.id]
                : [],
            ),
          };
        },
        command,
        planId: parsed.planId,
        changeId: parsed.changeId,
        expectedVersion: parsed.expectedVersion,
        decision: parsed.decision,
        nowMs: input.now(),
        todayDateKey: input.todayDateKey,
        mirrorJobId: input.identity.newUlid(),
        materialize: (snapshotJson, currentWorkouts, diffIds) =>
          materializePlanChange({
            snapshotJson,
            currentWorkouts,
            diffIds,
            planId: parsed.planId,
            command,
            newId: () => input.identity.newUlid(),
          }),
      });
      return PlanChangeApplyResultSchema.parse(result);
    },
  };
}
