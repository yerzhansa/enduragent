import type { IntentTranslationPort } from "@enduragent/engine";
import {
  PlanCreationActivateRpcParamsSchema,
  PlanCreationActivateRpcResultSchema,
  PlanCreationDiscardRpcParamsSchema,
  PlanCreationDiscardRpcResultSchema,
  PlanCreationPreviewRpcParamsSchema,
  PlanCreationPreviewRpcResultSchema,
  PlanCreationQuickChangeRpcParamsSchema,
  PlanCreationReadLimitsRpcParamsSchema,
  PlanCreationSetRpcParamsSchema,
  PlanCreationSetRpcResultSchema,
  PlanCreationStartRpcParamsSchema,
  PlanCreationStartRpcResultSchema,
  type LegacyPlanSummary,
  type PlanChangeEventSource,
  type PlanCreationCardModel,
  type PlanCreationOperations,
  type PlanCreationSetRpcResult,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  addCivilDays,
  dateKeyFromText,
  PlanCreationActivationResultSchema,
  PlanCreationStoreError,
  type PlanCreationErrorCode,
  type PlanCreationRepository,
  type PlanCreationSnapshot,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import type { AuthoredIdentity } from "@enduragent/kernel-node/home";
import { z } from "zod";
import { withSyncedRaces, type GoalEventCandidateSource } from "./goal-event-candidate-source.js";
import { planCreationActivation } from "./plan-creation-activation.js";
import { planCreationCard, type PlanCreationCardContext } from "./plan-creation-card.js";
import { buildPlanCreationDraft } from "./plan-creation-draft.js";
import { createStoredFtpFacts } from "./plan-creation-ftp-facts.js";
import {
  planCreationFtpFacts,
  validFtpOverride,
  type FtpFactsSource,
} from "./plan-creation-ftp.js";
import {
  encodePlanCreationInput,
  goalEventDate,
  readPlanCreationInputs,
  resolveGoal,
  type PlanCreationInputValue,
} from "./plan-creation-input.js";
import { readPlanCreationLimits } from "./plan-creation-limits.js";
import { quickChangeInput } from "./plan-creation-quick-changes.js";
import {
  createPlanLibraryOperations,
  type PlanLibraryOperations,
} from "./plan-library-operations.js";
import { dateText } from "./plan-calendar-status.js";
import { createUsualWeekSource, usualWeekWindow, type UsualWeekSource } from "./usual-week.js";

export interface PlanCreationHost extends PlanCreationOperations, PlanLibraryOperations {
  readCard(): Promise<PlanCreationCardModel | null>;
}

const ReplaySchema = z.object({
  creationId: z.string(),
  outcome: z.enum(["created", "resumed"]).optional(),
  version: z.number().int().positive().optional(),
});

const STORE_REJECTIONS: Partial<
  Record<PlanCreationErrorCode, Extract<PlanCreationSetRpcResult, { status: "rejected" }>["reason"]>
> = {
  "stale-version": "stale-version",
  "command-conflict": "command-conflict",
  "missing-creation": "no-unfinished-creation",
};

export function createPlanCreationOperations(input: {
  store: SqlStore & Pick<MigratorStore, "transaction">;
  lightPlanList?: boolean;
  repository: PlanCreationRepository;
  identity: AuthoredIdentity;
  crypto: Crypto;
  eventCandidates: GoalEventCandidateSource;
  eventSources: { read(): Promise<PlanChangeEventSource[]> };
  calendarConnected?: () => boolean;
  ftp?: { readonly athleteId: () => string | null };
  ftpFacts?: FtpFactsSource;
  usualWeek?: UsualWeekSource;
  firstDay?: () => number;
  intervalsConfigured?: () => boolean;
  legacyPlan?: () => Promise<LegacyPlanSummary | null>;
  translator?: IntentTranslationPort;
  today?: () => string;
  todayDateKey?: () => number;
  timezone?: () => string;
  now?: () => number;
}): PlanCreationHost {
  const today = input.today ?? (() => new Date().toISOString().slice(0, 10));
  const todayDateKey = input.todayDateKey ?? (() => dateKeyFromText(today()));
  const timezone = input.timezone ?? (() => "UTC");
  const now = input.now ?? Date.now;
  const firstDay = input.firstDay ?? (() => 1);
  const calendarConnected = input.calendarConnected ?? (() => false);
  const usualWeek = input.usualWeek ?? createUsualWeekSource(input.store, { today, timezone });
  const ftpFacts =
    input.ftpFacts ??
    (input.ftp === undefined
      ? undefined
      : createStoredFtpFacts({
          store: input.store,
          athleteId: input.ftp.athleteId,
          connected: calendarConnected,
          todayDateKey,
        }));
  const translator = input.translator ?? { translateIntent: async () => null };
  const digest = async (value: unknown): Promise<string> => {
    const bytes = await input.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(canonicalJson(value)),
    );
    return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  const stamp = async (commandId: string, requestDigest: string) => {
    const clock = input.identity.hlcStamp();
    return {
      commandId,
      requestDigest,
      nowMs: clock.physicalMs,
      deviceId: await input.identity.deviceId(),
      hlcPhysicalMs: clock.physicalMs,
      hlcCounter: clock.counter,
    };
  };
  const calendarWindow = async (): Promise<PlanCreationCardModel["calendarWindow"]> => {
    if (!calendarConnected()) return null;
    const active = await input.store.get("SELECT id FROM plan WHERE status='active' LIMIT 1");
    return {
      startDate: dateText(addCivilDays(todayDateKey(), active === undefined ? 0 : 1)),
      endDate: dateText(addCivilDays(todayDateKey(), 6)),
    };
  };
  const readContext = async (): Promise<PlanCreationCardContext> => {
    const day = today();
    const weekStart = firstDay();
    const [facts, week, window, races] = await Promise.all([
      ftpFacts?.read(),
      usualWeek.read(weekStart).catch(() => ({
        window: usualWeekWindow(day, weekStart),
        prefill: null,
        history: null,
      })),
      calendarWindow(),
      (async () => input.eventCandidates.read())().catch(() => []),
    ]);
    return {
      today: day,
      firstDay: weekStart,
      ftp: planCreationFtpFacts(facts),
      history: week.history,
      usualWeek: week,
      calendarWindow: window,
      races,
    };
  };
  const project = async (snapshot: PlanCreationSnapshot) =>
    planCreationCard(snapshot, await readContext());
  const readCard = async (): Promise<PlanCreationCardModel | null> => {
    const snapshot = await input.repository.readUnfinished();
    return snapshot === undefined ? null : project(snapshot);
  };
  const replayed = async (name: string, commandId: string, requestDigest: string) => {
    const row = await input.store.get(
      "SELECT request_digest,status,result_json FROM planning_command WHERE command_name=? AND command_id=?",
      [name, commandId],
    );
    if (row === undefined) return undefined;
    if (row.request_digest !== requestDigest) throw new PlanCreationStoreError("command-conflict");
    if (row.status !== "succeeded" || typeof row.result_json !== "string")
      throw new PlanCreationStoreError("corrupt-record");
    return JSON.parse(row.result_json) as unknown;
  };
  const projectAt = async (snapshot: PlanCreationSnapshot, version: number) =>
    project({
      ...snapshot,
      status: snapshot.status === "review" ? "review" : "in-progress",
      version,
      answers: snapshot.answers.filter((answer) => answer.creationVersion <= version),
    });
  const unfinished = async (creationId: string, expectedVersion: number) => {
    const snapshot = await input.repository.readUnfinished();
    if (snapshot === undefined || snapshot.id !== creationId)
      return { rejected: "no-unfinished-creation" as const, snapshot };
    if (snapshot.version !== expectedVersion)
      return { rejected: "stale-version" as const, snapshot };
    return { rejected: null, snapshot };
  };
  const rejectedSet = async (
    reason: Extract<PlanCreationSetRpcResult, { status: "rejected" }>["reason"],
    snapshot?: PlanCreationSnapshot,
  ): Promise<PlanCreationSetRpcResult> =>
    PlanCreationSetRpcResultSchema.parse({
      status: "rejected",
      reason,
      planCreation: snapshot === undefined ? await readCard() : await project(snapshot),
    });
  const validInput = (
    value: PlanCreationInputValue,
    snapshot: PlanCreationSnapshot,
    context: PlanCreationCardContext,
  ): boolean => {
    const seed = withSyncedRaces(snapshot.seed, context.races);
    switch (value.key) {
      case "goal":
        return (
          resolveGoal(value.value, seed) !== null &&
          (value.value.kind !== "event-manual" || value.value.date >= context.today)
        );
      case "overrides": {
        const { start, ftp } = value.value;
        const stored = readPlanCreationInputs(snapshot);
        const eventDate = goalEventDate(stored.goal, seed);
        return (
          (start === undefined ||
            (start >= context.today && (eventDate === null || start <= eventDate))) &&
          (ftp === undefined ||
            canonicalJson(ftp) === canonicalJson(stored.overrides.ftp ?? null) ||
            validFtpOverride(ftp, context.ftp))
        );
      }
      case "week":
      case "limits":
        return true;
    }
  };
  const record = async (
    command: { commandId: string; creationId: string; expectedVersion: number },
    requestDigest: string,
    resolve: (
      snapshot: PlanCreationSnapshot,
      context: PlanCreationCardContext,
    ) => PlanCreationInputValue | null,
  ): Promise<PlanCreationSetRpcResult> => {
    try {
      const replay = await replayed("plan_creation.answer", command.commandId, requestDigest);
      if (replay !== undefined) {
        const recorded = ReplaySchema.parse(replay);
        const snapshot = await input.repository.readUnfinished();
        if (snapshot === undefined || snapshot.id !== recorded.creationId)
          return await rejectedSet("no-unfinished-creation");
        return PlanCreationSetRpcResultSchema.parse({
          status: "set",
          planCreation: await projectAt(snapshot, recorded.version ?? snapshot.version),
        });
      }
      const current = await unfinished(command.creationId, command.expectedVersion);
      if (current.rejected !== null) return await rejectedSet(current.rejected, current.snapshot);
      const context = await readContext();
      const value = resolve(current.snapshot, context);
      if (value === null || !validInput(value, current.snapshot, context))
        return await rejectedSet("invalid-input", current.snapshot);
      const result = await input.repository.recordAnswer({
        command: await stamp(command.commandId, requestDigest),
        creationId: command.creationId,
        expectedVersion: command.expectedVersion,
        answerId: input.identity.newUlid(),
        answerKey: value.key,
        valueJson: encodePlanCreationInput(value),
      });
      return PlanCreationSetRpcResultSchema.parse({
        status: "set",
        planCreation: planCreationCard(result.snapshot, context),
      });
    } catch (error) {
      const reason =
        error instanceof PlanCreationStoreError ? STORE_REJECTIONS[error.code] : undefined;
      if (reason === undefined) throw error;
      return rejectedSet(reason);
    }
  };
  return {
    ...createPlanLibraryOperations({
      store: input.store,
      lightPlanList: input.lightPlanList ?? false,
      repository: input.repository,
      identity: input.identity,
      crypto: input.crypto,
      eventSources: input.eventSources,
      calendarConnected,
      intervalsConfigured: input.intervalsConfigured ?? calendarConnected,
      legacyPlan: input.legacyPlan ?? (async () => null),
      todayDateKey,
      timezone,
      now,
      stamp,
      digest,
      project,
    }),
    async "plan_creation.start"(request) {
      const parsed = PlanCreationStartRpcParamsSchema.parse(request);
      const requestDigest = await digest(parsed);
      try {
        const replay = await replayed("plan_creation.start", parsed.commandId, requestDigest);
        const prior = replay === undefined ? undefined : ReplaySchema.parse(replay);
        const current = prior === undefined ? await input.repository.readUnfinished() : undefined;
        const candidates =
          current === undefined && prior === undefined
            ? (await input.eventCandidates.read()).slice(0, 10).map((candidate) => ({
                candidateId: input.identity.newUlid(),
                ...(candidate.providerId === undefined ? {} : { providerId: candidate.providerId }),
                name: candidate.name,
                date: candidate.date,
                ...(candidate.priority === null ? {} : { priority: candidate.priority }),
              }))
            : [];
        const result = await input.repository.start({
          command: await stamp(parsed.commandId, requestDigest),
          creationId: current?.id ?? input.identity.newUlid(),
          seed: { schemaVersion: 1, eventCandidates: candidates },
        });
        return PlanCreationStartRpcResultSchema.parse({
          status: "started",
          outcome: prior?.outcome ?? (result.outcome === "created" ? "created" : "resumed"),
          planCreation:
            prior === undefined
              ? await project(result.snapshot)
              : await projectAt(result.snapshot, prior.version ?? result.snapshot.version),
        });
      } catch (error) {
        if (error instanceof PlanCreationStoreError && error.code === "command-conflict")
          return PlanCreationStartRpcResultSchema.parse({
            status: "rejected",
            reason: "command-conflict",
          });
        throw error;
      }
    },
    async "plan_creation.set"(request) {
      const parsed = PlanCreationSetRpcParamsSchema.parse(request);
      return record(parsed, await digest(parsed), () => parsed);
    },
    async "plan_creation.quick_change"(request) {
      const parsed = PlanCreationQuickChangeRpcParamsSchema.parse(request);
      return record(parsed, await digest(parsed), (snapshot, context) => {
        const card = planCreationCard(snapshot, context);
        const { goal, week, limits, overrides, draft } = card;
        if (goal === null || week.value === null || limits === null || draft === null) return null;
        return quickChangeInput(
          parsed.change,
          { goal, week: week.value, limits, overrides },
          draft,
          goalEventDate(goal, withSyncedRaces(snapshot.seed, context.races)),
        );
      });
    },
    async "plan_creation.read_limits"(request) {
      const parsed = PlanCreationReadLimitsRpcParamsSchema.parse(request);
      return readPlanCreationLimits(translator, parsed.text, today());
    },
    async "plan_creation.preview"(request) {
      const parsed = PlanCreationPreviewRpcParamsSchema.parse(request);
      const current = await unfinished(parsed.creationId, parsed.expectedVersion);
      if (current.rejected !== null)
        return PlanCreationPreviewRpcResultSchema.parse({
          status: "rejected",
          reason: current.rejected,
          planCreation: current.snapshot === undefined ? null : await project(current.snapshot),
        });
      const context = await readContext();
      const stored = readPlanCreationInputs(current.snapshot);
      const { goal, week } = stored;
      const build =
        goal === null || week === null
          ? null
          : buildPlanCreationDraft(
              {
                goal,
                week,
                limits: parsed.limits ?? stored.limits ?? { rules: [] },
                overrides: stored.overrides,
              },
              withSyncedRaces(current.snapshot.seed, context.races),
              context,
            );
      if (build === null)
        return PlanCreationPreviewRpcResultSchema.parse({
          status: "rejected",
          reason: "not-ready",
          planCreation: planCreationCard(current.snapshot, context, stored),
        });
      return PlanCreationPreviewRpcResultSchema.parse(
        build.kind === "draft"
          ? { status: "previewed", draft: build.draft }
          : { status: "no-workouts", explanation: build.explanation },
      );
    },
    async "plan_creation.activate"(request) {
      const parsed = PlanCreationActivateRpcParamsSchema.parse(request);
      const requestDigest = await digest(parsed);
      const replay = await replayed("plan_creation.activate", parsed.commandId, requestDigest);
      if (replay !== undefined)
        return PlanCreationActivateRpcResultSchema.parse({
          status: "activated",
          ...PlanCreationActivationResultSchema.parse(replay),
        });
      const snapshot = await input.repository.readUnfinished();
      if (snapshot === undefined || snapshot.id !== parsed.creationId)
        return PlanCreationActivateRpcResultSchema.parse({
          status: "rejected",
          reason: "not-ready",
          planCreation: snapshot === undefined ? null : await project(snapshot),
        });
      if (snapshot.version !== parsed.expectedVersion)
        throw new PlanCreationStoreError("version-conflict");
      const card = planCreationCard(snapshot, await readContext());
      if (card.step !== "draft" || card.draft === null)
        return PlanCreationActivateRpcResultSchema.parse({
          status: "rejected",
          reason: card.draftProblem === null ? "not-ready" : "no-workouts",
          planCreation: card,
        });
      if (card.draft.outputFingerprint !== parsed.outputFingerprint)
        return PlanCreationActivateRpcResultSchema.parse({
          status: "draft-changed",
          planCreation: card,
        });
      const result = await input.repository.activate(
        planCreationActivation({
          command: await stamp(parsed.commandId, requestDigest),
          request: parsed,
          draft: card.draft,
          buildContext: { today: today(), firstDay: firstDay(), ftp: card.ftp },
          todayDateKey: todayDateKey(),
          newId: () => input.identity.newUlid(),
        }),
      );
      return PlanCreationActivateRpcResultSchema.parse({ status: "activated", ...result });
    },
    async "plan_creation.discard"(request) {
      const parsed = PlanCreationDiscardRpcParamsSchema.parse(request);
      try {
        await input.repository.discard({
          command: await stamp(parsed.commandId, await digest(parsed)),
          creationId: parsed.creationId,
          expectedVersion: parsed.expectedVersion,
        });
        return PlanCreationDiscardRpcResultSchema.parse({ status: "discarded" });
      } catch (error) {
        if (
          error instanceof PlanCreationStoreError &&
          ["stale-version", "command-conflict", "no-unfinished-creation"].includes(error.code)
        )
          return PlanCreationDiscardRpcResultSchema.parse({
            status: "rejected",
            reason: error.code,
            planCreation: await readCard(),
          });
        throw error;
      }
    },
    readCard,
  };
}
