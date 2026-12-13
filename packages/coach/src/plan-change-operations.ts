import {
  PlanChangeModelSchema,
  PlanChangePendingCheckSchema,
  PlanChangeIntentSchema,
  PlanCloseRpcParamsSchema,
  PlanChangeFtpSourcesSchema,
  PlanChangeEventSourceSchema,
  PlanChangeApplyRpcParamsSchema,
  PlanChangeApplyResultSchema,
  PlanChangePreviewRpcParamsSchema,
  PlanChangePreviewResultSchema,
  PlanCreationDraftSchema,
  type PlanChangeRequest,
  type PlanChangeOperations,
  type PlanChangePendingCheck,
  type PlanChangeCheckProgress,
  type PlanChangePreviewRpcParams,
  type PlanChangePreviewResult,
} from "@enduragent/coach-contract";
import { readAppliedIntent } from "./plan-change-applied-intent.js";
import { materializePlanChange } from "./plan-change-materialize.js";
import { readCompletedWorkoutIds } from "./plan-change-undo.js";
import { dayChanged, restoresPlan } from "./plan-change-today.js";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  createPlanningPendingCheckRepository,
  PlanningPendingCheckSchema,
  PlanCreationStoreError,
  type PlanningPendingCheck,
  type PlanningCheckOwner,
  type PlanCreationCommandStamp,
  PlanChangePreviewStoreResultSchema,
  dateKeyFromText,
} from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { planChangeRaceWindow, readCyclingPlanFtpCandidates } from "@enduragent/sport-cycling";
import { z } from "zod";
import type { IntentTranslationPort } from "@enduragent/engine";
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
  ready(): Promise<void>;
  repropose(request: ReproposeRequest): Promise<PlanChangePreviewResult>;
}

export async function projectPendingChangeCheck(
  store: SqlStore,
  planId: string,
): Promise<PlanChangePendingCheck | null> {
  const row = await store.get(
    "SELECT pending_check_json FROM planning_plan WHERE plan_id=? AND status='active'",
    [planId],
  );
  if (row === undefined || row.pending_check_json === null) return null;
  const stored = PlanningPendingCheckSchema.parse(
    JSON.parse(z.string().parse(row.pending_check_json)),
  );
  if (stored.owner.planId !== planId) throw new PlanCreationStoreError("corrupt-record");
  return PlanChangePendingCheckSchema.parse(JSON.parse(stored.checkJson));
}

class ConfirmedPreviewRejected extends Error {
  constructor(readonly result: Extract<PlanChangePreviewResult, { status: "rejected" }>) {
    super(result.reason);
  }
}

export function createPlanChangeOperations(
  input: PlanChangePreviewInput & {
    logger: { warn(event: string): void };
    translator?: IntentTranslationPort;
  },
): PlanChangeHost {
  const { sha256, repository, stamp, admit, previewIntent, translate } =
    createPlanChangePreview(input);
  const timezone = input.timezone ?? (() => "UTC");
  const checks = createPlanningPendingCheckRepository(input.store);
  const running = new Map<string, { digest: string; result: Promise<PlanChangePreviewResult> }>();
  const checked = (
    planId: string,
    pendingCheck: PlanChangePendingCheck | null,
  ): PlanChangePreviewResult => ({ status: "checked", planId, pendingCheck });
  const stale = (): PlanChangePreviewResult => ({ status: "rejected", reason: "stale-version" });
  const parseResult = (json: string) => {
    const decoded: unknown = JSON.parse(json);
    const result = PlanChangePreviewResultSchema.safeParse(decoded);
    if (result.success) return result.data;
    const legacy = PlanChangePreviewStoreResultSchema.parse(decoded);
    return PlanChangePreviewResultSchema.parse(
      legacy.status === "previewed"
        ? { ...legacy, change: { ...legacy.change, undo: null } }
        : legacy,
    );
  };
  let recovery: Promise<void> | undefined;
  const ready = (): Promise<void> =>
    (recovery ??= (async () => {
      for (const { check, command } of await checks.listPendingCommands()) {
        const wire = PlanChangePendingCheckSchema.parse(JSON.parse(check.checkJson));
        const failed = PlanChangePendingCheckSchema.parse({
          ...wire,
          state: "error",
          message: "The answer check was interrupted. Try again.",
        });
        const clock = input.identity.hlcStamp();
        await checks.settle({
          command: {
            ...command,
            hlcPhysicalMs: clock.physicalMs,
            hlcCounter: clock.counter,
            nowMs: input.now(),
          },
          check: { ...check, state: "error", checkJson: canonicalJson(failed) },
          resultJson: canonicalJson(checked(check.owner.planId, failed)),
          staleResultJson: canonicalJson(stale()),
        });
      }
    })());
  const runCheck = async (
    request: PlanChangePreviewRpcParams,
    command: PlanCreationCommandStamp,
    changeRequest: Exclude<PlanChangeRequest, { kind: "intent" }>,
    onEvent?: (event: PlanChangeCheckProgress) => void,
  ): Promise<PlanChangePreviewResult> => {
    const prior = await input.store.get(
      "SELECT request_digest,status,result_json,aggregate_refs_json FROM planning_command WHERE command_name='plan_change.preview' AND command_id=?",
      [command.commandId],
    );
    if (prior !== undefined) {
      if (prior.request_digest !== command.requestDigest)
        return { status: "rejected", reason: "command-conflict" };
      if (prior.status === "succeeded") return parseResult(z.string().parse(prior.result_json));
      return stale();
    }
    const rejection = await admit(input.store);
    if (rejection !== null) return { status: "rejected", reason: rejection };
    const active = await input.store.get(
      "SELECT plan_id,version FROM planning_plan WHERE status='active'",
    );
    if (active === undefined) return { status: "rejected", reason: "no-active-plan" };
    if (active.plan_id !== request.planId || active.version !== request.expectedVersion)
      return stale();
    const owner: Extract<PlanningCheckOwner, { kind: "change" }> = {
      kind: "change",
      planId: request.planId,
      sourceVersion: request.expectedVersion,
      sourceChangeSequence: await repository.captureChangeSequence(request.planId),
    };
    const existing = await checks.read(owner);
    if (changeRequest.kind === "check-action" && changeRequest.action !== "retry") {
      if (existing?.checkId !== changeRequest.checkId) return stale();
      try {
        const resultJson = await checks.resolve({
          owner,
          command,
          checkId: changeRequest.checkId,
          async effect(store, stored) {
            const wire = PlanChangePendingCheckSchema.parse(JSON.parse(stored.checkJson));
            if (
              changeRequest.action === "cancel" ||
              (changeRequest.action === "skip" &&
                wire.state === "ready" &&
                wire.result.outcome !== "understood")
            )
              return canonicalJson(checked(request.planId, null));
            if (
              changeRequest.action !== "confirm" ||
              wire.state !== "ready" ||
              wire.result.outcome !== "understood" ||
              wire.result.value.kind === "inverse"
            )
              throw new PlanCreationStoreError("not-ready");
            const result = await previewIntent({
              store,
              planId: request.planId,
              expectedVersion: request.expectedVersion,
              expectedChangeSequence: owner.sourceChangeSequence,
              intent: wire.result.value,
              submittedText: wire.submission.text,
              command: {
                ...command,
                commandId: `answer-check-preview:${await sha256(canonicalJson({ commandId: command.commandId, checkId: wire.checkId }))}`,
              },
            });
            if (result.status === "rejected") throw new ConfirmedPreviewRejected(result);
            return canonicalJson(result);
          },
        });
        return parseResult(resultJson);
      } catch (error) {
        if (error instanceof ConfirmedPreviewRejected) return error.result;
        throw error;
      }
    }
    if (
      changeRequest.kind === "check-action" &&
      (existing?.checkId !== changeRequest.checkId || existing.state !== "error")
    )
      return stale();
    const previous =
      existing === null ? null : PlanChangePendingCheckSchema.parse(JSON.parse(existing.checkJson));
    const submission =
      changeRequest.kind === "text"
        ? { field: "change" as const, text: changeRequest.text }
        : previous?.submission;
    if (submission === undefined) return stale();
    const wire = PlanChangePendingCheckSchema.parse({
      schemaVersion: 1,
      checkId:
        changeRequest.kind === "check-action" ? changeRequest.checkId : input.identity.newUlid(),
      commandId: command.commandId,
      sourceVersion: owner.sourceVersion,
      attempt: changeRequest.kind === "check-action" ? (existing?.attempt ?? 0) + 1 : 1,
      submission,
      state: "busy",
    });
    const stored: PlanningPendingCheck = {
      owner,
      checkId: wire.checkId,
      commandId: wire.commandId,
      attempt: wire.attempt,
      state: "busy",
      submissionJson: canonicalJson(submission),
      checkJson: canonicalJson(wire),
    };
    const admission = await checks.admit({
      command,
      check: stored,
      ...(existing === null ? {} : { replacesCheckId: existing.checkId }),
    });
    if (admission.status === "replayed") return parseResult(admission.resultJson);
    if (admission.status === "pending") return stale();
    onEvent?.({ type: "answer-check", planId: request.planId, pendingCheck: wire });
    let completed: PlanChangePendingCheck;
    try {
      const result = await translate({
        planId: request.planId,
        expectedVersion: owner.sourceVersion,
        expectedChangeSequence: owner.sourceChangeSequence,
        text: submission.text,
        translator: input.translator,
      });
      completed = PlanChangePendingCheckSchema.parse({ ...wire, state: "ready", result });
    } catch {
      completed = PlanChangePendingCheckSchema.parse({
        ...wire,
        state: "error",
        message: "I could not check that request. Try again.",
      });
    }
    const clock = input.identity.hlcStamp();
    const result = await checks.settle({
      command: {
        ...command,
        nowMs: input.now(),
        hlcPhysicalMs: clock.physicalMs,
        hlcCounter: clock.counter,
      },
      check: { ...stored, state: completed.state, checkJson: canonicalJson(completed) },
      resultJson: canonicalJson(checked(request.planId, completed)),
      staleResultJson: canonicalJson(stale()),
    });
    return parseResult(result.resultJson);
  };
  return {
    ready,
    async repropose(request) {
      await ready();
      return previewIntent({
        ...request,
        command: await stamp({ commandId: input.identity.newUlid() }),
      });
    },
    async "plan_change.preview"(request, onEvent) {
      await ready();
      const parsed = PlanChangePreviewRpcParamsSchema.safeParse(request);
      if (!parsed.success) {
        PlanCloseRpcParamsSchema.parse({
          commandId: request.commandId,
          planId: request.planId,
          expectedVersion: request.expectedVersion,
        });
        const rawIntent =
          "intent" in request
            ? request.intent
            : request.request.kind === "intent"
              ? request.request.intent
              : undefined;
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
      const changeRequest: PlanChangeRequest =
        "request" in parsed.data
          ? parsed.data.request
          : { kind: "intent", intent: parsed.data.intent };
      if (changeRequest.kind === "intent")
        return previewIntent({ ...parsed.data, intent: changeRequest.intent, command });
      const current = running.get(command.commandId);
      if (current !== undefined)
        return current.digest === command.requestDigest
          ? current.result
          : { status: "rejected", reason: "command-conflict" };
      const result = runCheck(parsed.data, command, changeRequest, onEvent).catch(
        (error: unknown): PlanChangePreviewResult => {
          if (
            error instanceof PlanCreationStoreError &&
            ["stale-version", "not-ready", "command-conflict"].includes(error.code)
          )
            return {
              status: "rejected",
              reason: error.code === "command-conflict" ? "command-conflict" : "stale-version",
            };
          throw error;
        },
      );
      running.set(command.commandId, { digest: command.requestDigest, result });
      try {
        return await result;
      } finally {
        running.delete(command.commandId);
      }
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
