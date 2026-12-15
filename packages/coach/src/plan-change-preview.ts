import { confirmedLimitsText, draftLimitsIfConfirmed } from "./draft-limits.js";
import {
  PlanChangeModelSchema,
  PlanChangePreviewResultSchema,
  PlanCreationDraftSchema,
  type PlanChangeIntent,
  isCalendarPlanChangeIntent,
  type PlanChangeEventSource,
  type PlanChangePreviewResult,
  type PlanChangesPaused,
  type PlanCreationDraft,
} from "@enduragent/coach-contract";
import { readAppliedIntent, readStandingIntents } from "./plan-change-applied-intent.js";
import { applyPlanChangeRule, planChangeRules } from "./plan-change-rules.js";
import { metadataChanged, readCompletedWorkoutIds } from "./plan-change-undo.js";
import {
  isDayBound,
  keepEasyEnded,
  keepEasyRefusal,
  restoresPlan,
  todayPremise,
} from "./plan-change-today.js";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  createPlanChangeRepository,
  PlanCreationStoreError,
  type PlanCreationCommandStamp,
  type PlanCreationStore,
  createPlanWorkoutMatchRepository,
  PlanChangeEnvelopeSchema,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import type { AuthoredIdentity } from "@enduragent/kernel-node/home";
import {
  applyScheduleIntent,
  applySupportingEventIntent,
  supportingEventWorkoutLimitExplanation,
  planChangeRaceWindow,
  readCyclingPlanFtpCandidates,
  readTodayChoice,
} from "@enduragent/sport-cycling";
import { dayStartInTZ, type PlanFtpAdapter } from "@enduragent/engine/sport";
import { z } from "zod";
import type { IntentTranslationPort } from "@enduragent/engine";
import {
  changeTranslationFacts,
  translateChangeRequest,
  type TranslationReply,
} from "./plan-change-translator.js";
import { eventTitles, titles } from "./plan-change-titles.js";
import type { ReproposeRequest } from "./plan-change-kept-edits.js";

export const PROPOSAL_STALE_AFTER_HOURS = 24;

function races({ supportingEvents }: Pick<PlanCreationDraft, "supportingEvents">) {
  return supportingEvents.map(({ name, date, role }) => ({ name, date, role }));
}

export async function readPlanChangesPaused(input: {
  calendarConnected: () => Promise<boolean>;
  syncStatus: () => Promise<{ lastSuccessfulSyncAtMs: number | null; awaitingSync: boolean }>;
  now: () => number;
}): Promise<PlanChangesPaused> {
  if (!(await input.calendarConnected())) return null;
  const { lastSuccessfulSyncAtMs } = await input.syncStatus();
  return lastSuccessfulSyncAtMs !== null &&
    input.now() - lastSuccessfulSyncAtMs > PROPOSAL_STALE_AFTER_HOURS * 60 * 60 * 1000
    ? { reason: "sync-stale", lastSuccessfulSyncAtMs }
    : null;
}

export async function readClosedPlanOccupiesToday(
  store: SqlStore,
  todayDateKey: number,
): Promise<boolean> {
  return (
    (await store.get(
      `SELECT 1 FROM plan_workout workout
    JOIN planning_plan plan ON plan.plan_id=workout.plan_id
    JOIN plan_reconciliation_item item ON item.plan_workout_id=workout.id
    JOIN plan_reconciliation_job job ON job.id=item.job_id
    WHERE plan.status='closed' AND workout.date_key=? AND item.date_key=?
      AND job.kind='mirror' AND item.operation='create' AND item.status IN ('created','verified')
    LIMIT 1`,
      [todayDateKey, todayDateKey],
    )) !== undefined
  );
}

export function projectTodayChoice(
  draft: z.infer<typeof PlanCreationDraftSchema>,
  todayDateKey: number,
  occupiedByClosedPlan: boolean,
  completedWorkoutIds: ReadonlySet<string> = new Set(),
  timezone = "UTC",
) {
  if (draft.mode !== "flexible") return null;
  const limits = draftLimitsIfConfirmed(draft);
  if (limits === null) return null;
  const choice = readTodayChoice({
    draft,
    todayDateKey,
    occupiedByClosedPlan,
    completedWorkoutIds,
    answers: limits,
  });
  return choice === null ? null : { ...choice, dayStartMs: dayStartInTZ(choice.date, timezone) };
}

export function choiceRejection(
  choice: ReturnType<typeof projectTodayChoice>,
  workoutId: string,
): string | null {
  if (choice?.eligible.some((workout) => workout.workoutId === workoutId)) return null;
  return (
    choice?.blocked.find((workout) => workout.workoutId === workoutId)?.reason ??
    "This Workout is no longer eligible."
  );
}

async function eventNeedsSource(
  store: SqlStore,
  planId: string,
  intent: Extract<PlanChangeIntent, { kind: "supporting-event" }>,
  inverse: boolean,
): Promise<boolean> {
  if (intent.operation === "add") return intent.providerId !== undefined;
  if (intent.operation === "manual") return false;
  const revisions = await store.all(
    "SELECT snapshot_json FROM plan_revision WHERE plan_id=? ORDER BY revision_number DESC LIMIT ?",
    [planId, inverse ? 2 : 1],
  );
  return revisions.some((revision) =>
    PlanCreationDraftSchema.parse(
      JSON.parse(z.string().parse(revision.snapshot_json)),
    ).supportingEvents.some(
      (event) => event.id === intent.eventId && event.source.kind === "synced",
    ),
  );
}

export function insideTransaction(store: SqlStore & Pick<MigratorStore, "transaction">) {
  return {
    exec: store.exec.bind(store),
    get: store.get.bind(store),
    all: store.all.bind(store),
    run: store.run.bind(store),
    close: store.close.bind(store),
    transaction: <T>(run: () => Promise<T>): Promise<T> => run(),
  };
}

export interface PlanChangePreviewInput {
  store: SqlStore & Pick<MigratorStore, "transaction">;
  identity: AuthoredIdentity;
  crypto: Crypto;
  todayDateKey: () => number;
  timezone?: () => string;
  now: () => number;
  calendarConnected: () => Promise<boolean>;
  ftp: Pick<PlanFtpAdapter, "read">;
  eventSources: { read(): Promise<PlanChangeEventSource[]> };
  language?: (text: string) => Promise<string>;
}

export function createPlanChangePreview(input: PlanChangePreviewInput) {
  const timezone = input.timezone ?? (() => "UTC");
  const sha256 = async (text: string): Promise<string> => {
    const digest = await input.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  const repository = createPlanChangeRepository(input.store, {
    newId: () => input.identity.newUlid(),
    sha256,
  });
  const stamp = async (request: { commandId: string }) => {
    const requestDigest = await sha256(canonicalJson(request));
    const clock = input.identity.hlcStamp();
    return {
      commandId: request.commandId,
      requestDigest,
      nowMs: clock.physicalMs,
      deviceId: await input.identity.deviceId(),
      hlcPhysicalMs: clock.physicalMs,
      hlcCounter: clock.counter,
    };
  };
  const admit = async (store: SqlStore) =>
    (
      await readPlanChangesPaused({
        calendarConnected: input.calendarConnected,
        syncStatus: () => createPlanWorkoutMatchRepository(store).readSyncStatus(),
        now: input.now,
      })
    )?.reason ?? null;
  const previewIntent = async ({
    store = input.store,
    planId,
    expectedVersion,
    intent,
    command,
    expectedChangeSequence,
    submittedText,
    premises: carried = [],
  }: {
    store?: PlanCreationStore;
    planId: string;
    expectedVersion: number;
    intent: PlanChangeIntent;
    command: PlanCreationCommandStamp;
    expectedChangeSequence?: number;
    submittedText?: string;
    premises?: ReproposeRequest["premises"];
  }): Promise<PlanChangePreviewResult> => {
    if (intent.kind === "ftp") return { status: "rejected", reason: "invalid-intent" };
    let occupiedByClosedPlan = false;
    let previewTodayDateKey: number;
    let ftpCandidates: Awaited<ReturnType<typeof readCyclingPlanFtpCandidates>> = [];
    let eventSources: PlanChangeEventSource[] = [];
    let standing: Awaited<ReturnType<typeof readStandingIntents>> = [];
    const previewRepository = createPlanChangeRepository(store, {
      newId: () => input.identity.newUlid(),
      sha256,
    });
    const result = await previewRepository.preview({
      ...(expectedChangeSequence === undefined ? {} : { expectedChangeSequence }),
      async admit(store) {
        const rejection = await admit(store);
        if (rejection !== null) return rejection;
        previewTodayDateKey = input.todayDateKey();
        standing = await readStandingIntents(store, planId);
        if (intent.kind === "choose-workout")
          occupiedByClosedPlan = await readClosedPlanOccupiesToday(store, previewTodayDateKey);
        const original =
          intent.kind === "inverse"
            ? await readAppliedIntent(store, planId, intent.changeId)
            : null;
        if (original?.kind === "ftp") ftpCandidates = await readCyclingPlanFtpCandidates(input.ftp);
        const eventIntent =
          intent.kind === "supporting-event"
            ? intent
            : original?.kind === "supporting-event"
              ? original
              : null;
        if (
          eventIntent !== null &&
          (await eventNeedsSource(store, planId, eventIntent, intent.kind === "inverse"))
        )
          eventSources = await input.eventSources.read();
        return null;
      },
      command,
      planId,
      expectedVersion,
      nowMs: input.now(),
      changeId: input.identity.newUlid(),
      build({
        snapshotJson,
        previousSnapshotJson,
        newestApplied,
        currentRevisionNumber,
        completedWorkoutIds,
      }) {
        const draft = PlanCreationDraftSchema.parse(JSON.parse(snapshotJson));
        if (
          intent.kind === "inverse" &&
          (newestApplied?.changeId !== intent.changeId ||
            newestApplied.resultRevisionNumber !== currentRevisionNumber ||
            previousSnapshotJson === null ||
            PlanChangeModelSchema.shape.intent.parse(newestApplied.intent).kind === "inverse" ||
            isCalendarPlanChangeIntent(
              PlanChangeModelSchema.shape.intent.parse(newestApplied.intent),
            ))
        )
          return { status: "rejected", reason: "invalid-intent" };
        if (intent.kind === "choose-workout") {
          const message = choiceRejection(
            projectTodayChoice(
              draft,
              previewTodayDateKey,
              occupiedByClosedPlan,
              completedWorkoutIds,
              timezone(),
            ),
            intent.workoutId,
          );
          if (message !== null) return { status: "rejected", reason: "invalid-intent", message };
        }
        const refusal = keepEasyRefusal(intent, standing, previewTodayDateKey);
        if (refusal !== null)
          return { status: "rejected", reason: "invalid-intent", explanation: refusal };
        const transformation = {
          draft,
          completedWorkoutIds,
          todayDateKey: previewTodayDateKey,
        };
        const originalIntent =
          intent.kind === "inverse" && newestApplied !== null
            ? PlanChangeModelSchema.shape.intent.parse(newestApplied.intent)
            : null;
        const eventIntent =
          intent.kind === "supporting-event"
            ? intent
            : originalIntent?.kind === "supporting-event"
              ? originalIntent
              : null;
        const previousDraft =
          intent.kind === "inverse" && previousSnapshotJson !== null
            ? PlanCreationDraftSchema.parse(JSON.parse(previousSnapshotJson))
            : null;
        const existingEvent =
          eventIntent !== null && "eventId" in eventIntent
            ? [...draft.supportingEvents, ...(previousDraft?.supportingEvents ?? [])].find(
                (event) => event.id === eventIntent.eventId,
              )
            : undefined;
        const providerId =
          eventIntent?.operation === "add"
            ? eventIntent.providerId
            : existingEvent?.source.kind === "synced"
              ? existingEvent.source.providerId
              : undefined;
        const eventSource = eventSources.find((source) => source.providerId === providerId);
        const rules = planChangeRules(draft, standing);
        if (providerId !== undefined && eventSource === undefined)
          return {
            status: "rejected",
            reason: "invalid-intent",
            explanation: "Accept synchronized event updates through a fresh source-update preview.",
          };
        const transformed =
          intent.kind === "supporting-event"
            ? applySupportingEventIntent({
                ...transformation,
                intent,
                ...(intent.operation === "add" ? { eventId: input.identity.newUlid() } : {}),
                ...(eventSource === undefined ? {} : { source: eventSource }),
                rules,
              })
            : intent.kind === "inverse"
              ? applyScheduleIntent({
                  ...transformation,
                  intent,
                  previousDraft: previousDraft ?? PlanCreationDraftSchema.parse(null),
                })
              : intent.kind === "end-no-hard-training"
                ? keepEasyEnded({ draft, intent, standing, completedWorkoutIds })
                : applyPlanChangeRule({ ...transformation, intent, rules });
        if (!("after" in transformed))
          return {
            status: "rejected",
            reason: "invalid-intent",
            explanation: transformed.explanation,
          };
        const { after, diff, totals } = transformed;
        if (eventIntent !== null) {
          const explanation = supportingEventWorkoutLimitExplanation(after);
          if (explanation !== null)
            return { status: "rejected", reason: "invalid-intent", explanation };
        }
        if (!PlanCreationDraftSchema.safeParse(after).success)
          return { status: "rejected", reason: "invalid-intent" };
        if (intent.kind === "inverse" && diff.length === 0 && !metadataChanged(draft, after))
          return { status: "rejected", reason: "invalid-intent" };
        const correctsFtp = originalIntent?.kind === "ftp";
        const window =
          correctsFtp || restoresPlan(intent)
            ? null
            : planChangeRaceWindow({
                goal: draft.goal,
                diff,
                todayDateKey: transformation.todayDateKey,
              });
        if (window !== null) return { status: "rejected", reason: "race-window", window };
        return {
          afterSnapshotJson: canonicalJson(after),
          envelope: PlanChangeEnvelopeSchema.parse({
            title:
              intent.kind === "supporting-event"
                ? eventTitles[intent.operation]
                : titles[intent.kind],
            ...(intent.kind === "choose-workout"
              ? { details: "Only this Workout will receive today’s date after confirmation." }
              : {}),
            intent,
            diff,
            totals,
            supersedes: null,
            premises: [
              ...carried,
              ...(submittedText !== undefined
                ? [
                    {
                      id: "request",
                      label: "Your request",
                      source: "Your typed change request",
                      value: { kind: "text", text: submittedText },
                    },
                  ]
                : []),
              ...(eventSource === undefined
                ? []
                : [
                    {
                      id: "event-source",
                      label: "Supporting Event source at this decision",
                      source: "Intervals.icu event",
                      value: eventSource,
                    },
                  ]),
              ...(isDayBound(intent) ? [todayPremise(previewTodayDateKey)] : []),
              ...(correctsFtp
                ? [
                    {
                      id: "ftp-sources",
                      label: "FTP source comparison at this decision",
                      source: "Saved profile and synchronized FTP evidence",
                      value: {
                        acceptedPlanFtp: draft.ftp,
                        requestedFtp: after.ftp,
                        candidates: ftpCandidates,
                      },
                    },
                  ]
                : []),
              {
                id: "confirmed-limits",
                label: "Confirmed Plan limits",
                source: "Your confirmed answers",
                value: confirmedLimitsText(draft),
              },
              ...(intent.kind === "inverse" && newestApplied !== null
                ? [
                    {
                      id: "undone-change",
                      label: "Applied Change",
                      source: "Plan history",
                      value: { changeId: newestApplied.changeId, title: newestApplied.title },
                    },
                  ]
                : []),
            ],
            confidence:
              "Moderate confidence. Based on your confirmed limits and the available training record.",
            supportingEvents: { before: races(draft), after: races(after) },
          }),
        };
      },
    });
    return PlanChangePreviewResultSchema.parse(
      result.status === "previewed"
        ? { ...result, change: { ...result.change, undo: null } }
        : result,
    );
  };
  const translate = async ({
    planId,
    expectedVersion,
    expectedChangeSequence,
    text,
    conversation,
    translator,
    reply,
  }: {
    planId: string;
    expectedVersion: number;
    expectedChangeSequence: number;
    text: string;
    conversation?: Parameters<IntentTranslationPort["translateIntent"]>[2]["conversation"];
    translator?: IntentTranslationPort;
    reply?: TranslationReply;
  }) => {
    const current = await repository.readUndoContext(planId);
    if (current === null) throw new PlanCreationStoreError("stale-version");
    const draft = PlanCreationDraftSchema.parse(JSON.parse(current.snapshotJson));
    const today = input.todayDateKey();
    const choice = projectTodayChoice(
      draft,
      today,
      await readClosedPlanOccupiesToday(input.store, today),
      await readCompletedWorkoutIds(input.store, planId),
      timezone(),
    );
    const language = await input.language?.(text);
    const currentOwner = await input.store.get(
      "SELECT version FROM planning_plan WHERE plan_id=? AND status='active'",
      [planId],
    );
    if (
      currentOwner?.version !== expectedVersion ||
      (await repository.captureChangeSequence(planId)) !== expectedChangeSequence
    )
      throw new PlanCreationStoreError("stale-version");
    return translateChangeRequest(text, {
      eligibleWorkouts: (choice?.eligible ?? []).map(({ workoutId }) => ({ workoutId })),
      supportingEvents: draft.supportingEvents.map(({ id }) => ({ id })),
      translator,
      reply,
      conversation,
      ...(await changeTranslationFacts(input.store, planId, today, language)),
    });
  };
  return { store: input.store, sha256, repository, stamp, admit, previewIntent, translate };
}

export type PlanChangePreview = ReturnType<typeof createPlanChangePreview>;
