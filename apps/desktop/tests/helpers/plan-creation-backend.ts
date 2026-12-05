import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createNodeImportRuntime } from "@enduragent/kernel-node/ingest";
import { mapActivityLanding } from "../../../../packages/sync-intervals-icu/src/landing.js";
import { fitFile } from "../../../../packages/coach/tests/helpers/fit-file.js";
import { ScriptedAnswerChecker } from "./answer-check-translator.js";
import {
  AnswerCoachCardRpcParamsSchema,
  GetTimelinePageRpcParamsSchema,
  ListPlansParamsSchema,
  PlanCloseRpcParamsSchema,
  PlanCreationDraftSchema,
  PlanChangePreviewRpcParamsSchema,
  PlanChangeApplyRpcParamsSchema,
  type SupportingEvent,
  type PlanChangeApplyRpcParams,
  type PlanChangeApplyRpcResult,
  type PlanChangePreviewRpcParams,
  type PlanCreationAnswerInput,
  PlanCreationActivateRpcParamsSchema,
  PlanCreationPreviewRpcParamsSchema,
  PlanCalendarRpcParamsSchema,
  type LegacyPlanSummary,
  type PlanCreationCardModel,
  type PlanningRequestDelivery,
  type ChatAttachmentComposerItem,
  type PlanReferenceSelection,
  type TranscriptPageTurn,
} from "@enduragent/coach-contract";
import {
  createPlanCreationRepository,
  createPlanWorkoutMatchRepository,
  type PlanCreationRepository,
} from "@enduragent/kernel/planning";
import { createPlanCalendarOperations } from "../../../../packages/coach/src/plan-calendar-operations.js";
import { checkFtp } from "../../../../packages/coach/src/one-ftp.js";
import { createStoredFtpTestResults } from "../../../../packages/coach/src/one-ftp-tests.js";
import {
  createFakeIcuSportSettings,
  landIcuEstimate,
  landIcuRideSettings,
  landIcuStreams,
} from "./icu-ftp-fake.js";
import { seedPastFtpChange } from "./past-ftp-change.js";
import { createFakeRideFiles, type FakeRideFile } from "./ride-file-fake.js";
import { recordSuccessfulIntervalsSync } from "./intervals-sync.js";
import type { PlanMirrorCalendarPort } from "@enduragent/engine";
import type { CalendarMirrorPort } from "@enduragent/engine/calendar";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import {
  createPlanCalendarDrain,
  type PlanCalendarDrain,
} from "../../../../packages/coach/src/plan-calendar-drain.js";
import {
  createCoachTimelineRepository,
  runMigrations,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  createPlanCreationOperations,
  type PlanCreationHost,
} from "../../../../packages/coach/src/plan-creation-operations.js";
import { createPlanChangeOperations } from "../../../../packages/coach/src/plan-change-operations.js";
import { applyReportingIntervals } from "../../../../packages/coach/src/plan-change-sending.js";
import { planCreationPort } from "../../../../packages/coach/src/desktop-plan-creation-rules.js";
import { createPlanningReadService } from "../../../../packages/coach/src/planning-read-service.js";
import { createPlanChangeEventSourceReader } from "../../../../packages/coach/src/plan-change-event-source-reader.js";
import { createGoalEventCandidateSource } from "../../../../packages/coach/src/goal-event-candidate-source.js";
import type { RideVerdictModel } from "../../../../packages/coach/src/plan-calendar-review.js";
import type {
  CoachTextFacts,
  MorningCheckWriterFacts,
  WeekReviewWriterFacts,
} from "@enduragent/engine/coach-text-writer";
import {
  createCoachCards,
  type CoachCards,
} from "../../../../packages/coach/src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../../../../packages/coach/src/coach-timeline/sqlite-conversation-store.js";
import { readTimelinePage } from "../../../../packages/coach/src/coach-timeline/timeline-page.js";
import { createMorningChecks } from "../../../../packages/coach/src/proactive-cards/morning-check.js";
import {
  createProactiveCards,
  type ProactiveCards,
} from "../../../../packages/coach/src/proactive-cards/wiring.js";
import { canonicalJson } from "@enduragent/kernel/archive";
import type { DesktopFixtureScript } from "./desktop-fixture.js";
import { createBaseFixtureScript } from "./base-fixture-script.js";
import {
  createPlanInspectionFixtureScript,
  PLAN_INSPECTION_TURNS,
} from "./plan-inspection-live.js";

export interface IntervalsRideActivity extends Readonly<Record<string, unknown>> {
  readonly id: string;
  readonly start_date: string;
  readonly elapsed_time: number;
}

const emptyAttachmentComposer = {
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "test", model: "text-only", transport: "test" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "model_incompatible",
      source: "maintained_catalogue",
      checkedAt: "1998-09-02T00:00:00.000Z",
    },
  },
  draft: null,
} as const;

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

interface QueuedMessage {
  readonly queuedMessageId: string;
  readonly messageId: string;
  readonly submissionId: string;
  readonly attachmentIds: readonly string[];
  readonly text: string;
  readonly kind: "ordinary" | "slash-command";
  readonly position: number;
  readonly restored: false;
}

interface CoachReply {
  readonly text: string;
  readonly planReference?: PlanReferenceSelection;
  readonly opensPlanCreation?: true;
}

const ordinaryCoachReply = "Keep the effort conversational and finish feeling fresh.";
const completedAt = "1998-09-02T00:00:00.000Z";
const unavailableCalendar = async (): Promise<never> => {
  throw new TypeError("Synthetic intervals.icu calendar is not configured");
};
const NO_CALENDAR: CalendarMirrorPort = {
  listEvents: unavailableCalendar,
  readEvent: unavailableCalendar,
  createEvent: unavailableCalendar,
  updateEvent: unavailableCalendar,
  deleteEvent: unavailableCalendar,
};
const fixtureId = (value: string) => `${"0".repeat(26 - value.length)}${value}`;
const activePlanId = fixtureId("A");
const closedPlanId = fixtureId("B");
const pastChats = [
  {
    boundaryRef: "a".repeat(64),
    boundaryAt: "1998-08-01T00:00:00.000Z",
    reason: "explicit-reset" as const,
    turnCount: 2,
  },
];

export interface StoredPlanCreationAnswerRow {
  readonly sequence: number;
  readonly creation_version: number;
  readonly answer_key: string;
  readonly scope: string;
  readonly value_json: string;
}

const response = (value: unknown): readonly string[] => [JSON.stringify(value)];

export class PlanCreationBackend {
  readonly script: DesktopFixtureScript;
  readonly creationRequests: ScriptRequest[] = [];
  readonly checker = new ScriptedAnswerChecker(() => this.civilDate);
  readonly closeRequests: ScriptRequest[] = [];
  readonly changeApplyResponses: {
    readonly params: PlanChangeApplyRpcParams;
    readonly result: PlanChangeApplyRpcResult;
  }[] = [];
  readonly planListRequests: ScriptRequest[] = [];
  readonly oldPlanRequests: PlanningRequestDelivery[] = [];
  readonly verdictRequests: CoachTextFacts[] = [];
  readonly verdictReplies: string[] = [];
  readonly morningCheckRequests: MorningCheckWriterFacts[] = [];
  readonly morningCheckReplies: string[] = [];
  readonly weekReviewRequests: WeekReviewWriterFacts[] = [];
  readonly weekReviewReplies: string[] = [];
  credentialRejected = false;
  readonly requestedMethods: string[] = [];
  private readonly verdicts: RideVerdictModel = {
    available: () => true,
    writeCoachText: async (facts) => {
      this.verdictRequests.push(facts);
      return this.verdictReplies.shift() ?? "Steady from start to finish, as planned.";
    },
  };
  private store: (SqlStore & MigratorStore) | undefined;
  private timeline:
    | {
        readonly repository: ReturnType<typeof createCoachTimelineRepository>;
        readonly cards: CoachCards;
      }
    | undefined;
  private repository: PlanCreationRepository | undefined;
  private host: PlanCreationHost | undefined;
  private changes: ReturnType<typeof createPlanChangeOperations> | undefined;
  private reportingApply:
    | ((params: PlanChangeApplyRpcParams) => Promise<PlanChangeApplyRpcResult>)
    | undefined;
  private calendarDrain: PlanCalendarDrain | undefined;
  private calendar:
    | {
        readonly store: SqlStore & MigratorStore;
        readonly operations: ReturnType<typeof createPlanCalendarOperations>;
      }
    | undefined;
  private proactive:
    | { readonly store: SqlStore & MigratorStore; readonly cards: ProactiveCards }
    | undefined;
  readonly rideFiles = createFakeRideFiles();
  planStateReadFails = false;
  planListReadFails = false;
  planningRequestsReadFails = false;
  syncFails = false;
  syncs = 0;
  syncCapture: ((store: SqlStore & MigratorStore) => Promise<void>) | null = null;
  private sequence = 0;
  private instant = 883_612_800_000;
  readonly icuFtp = createFakeIcuSportSettings(
    { id: 77, ftp: null, indoorFtp: null, updated: "1998-01-01T00:00:00.000+00:00" },
    () => this.instant,
  );
  private civilDate = "1998-01-01";
  private closeFails = false;
  private queueRevision = 0;
  private queue: QueuedMessage[] = [];
  private transcript: TranscriptPageTurn[] = [];
  private nextReply: CoachReply | null = null;
  private draftAttachments: ChatAttachmentComposerItem[] = [];
  private draftText = "";
  private ftpReadsHeld: (() => void)[] | null = null;
  private syncedEventCandidate = {
    id: 17,
    name: "Local supporting ride",
    start_date_local: "1998-01-10T09:00:00",
    category: "RACE_B",
  };

  setSyncedEventCandidate(candidate: Partial<typeof this.syncedEventCandidate>): void {
    this.syncedEventCandidate = { ...this.syncedEventCandidate, ...candidate };
  }

  async readSyncedEventCandidates() {
    return createPlanChangeEventSourceReader({
      calendarConnected: () => this.options.calendarConnected ?? Boolean(this.options.calendar),
      readLatest: () => ({ planned_workouts: [this.syncedEventCandidate] }),
    }).read();
  }

  constructor(
    private readonly databasePath: string,
    coexistence = false,
    private readonly options: {
      readonly calendar?: PlanMirrorCalendarPort & { readonly mirror: CalendarMirrorPort };
      readonly calendarConnected?: boolean;
      readonly waitForApprove?: boolean;
      readonly legacy?: LegacyPlanSummary | null;
      readonly keepsDraftText?: boolean;
      readonly syncKicksCalendar?: boolean;
      readonly turnStartDelayMs?: number;
      readonly proactiveCards?: boolean;
    } = {},
  ) {
    const base = coexistence ? createPlanInspectionFixtureScript() : createBaseFixtureScript();
    this.script = {
      onStreamRequest: async (value, emitFrame) => {
        const request = value as ScriptRequest;
        if (request.method === "plan_creation.answer") {
          this.creationRequests.push(request);
          return JSON.stringify(
            await this.requireHost()["plan_creation.answer"](
              request.params as Parameters<PlanCreationHost["plan_creation.answer"]>[0],
              (event) => emitFrame(JSON.stringify({ event })),
            ),
          );
        }
        if (request.method === "plan_change.preview") {
          this.creationRequests.push(request);
          if (this.changes === undefined)
            throw new TypeError("Plan Change operations are unavailable");
          return JSON.stringify(
            await this.changes["plan_change.preview"](
              PlanChangePreviewRpcParamsSchema.parse(request.params),
              (event) => emitFrame(JSON.stringify({ event })),
            ),
          );
        }
        if (base.onStreamRequest !== undefined) return base.onStreamRequest(value, emitFrame);
        const frames = await this.script.onRequest(value);
        for (const frame of frames.slice(0, -1)) emitFrame(frame);
        return frames.at(-1) ?? "null";
      },
      onRequest: async (value) => {
        const request = value as ScriptRequest;
        this.requestedMethods.push(request.method);
        if (request.method === "getTimelinePage") {
          return response(
            await readTimelinePage(
              this.requireTimeline().repository,
              GetTimelinePageRpcParamsSchema.parse(request.params),
            ),
          );
        }
        if (request.method === "answerCoachCard") {
          return response(
            await this.requireTimeline().cards.answer(
              AnswerCoachCardRpcParamsSchema.parse(request.params),
            ),
          );
        }
        if (request.method.startsWith("plan_creation.")) this.creationRequests.push(request);
        if (request.method.startsWith("plan_change.")) this.creationRequests.push(request);
        if (coexistence && request.method === "listArchivedConversations") {
          return response({
            schemaVersion: 1,
            conversations: [
              {
                boundaryRef: "b".repeat(64),
                boundaryAt: "1998-08-25T08:00:00.000Z",
                reason: "explicit-reset",
                turnCount: 2,
              },
            ],
            truncated: false,
          });
        }
        if (coexistence && request.method === "getArchivedTranscriptPage") {
          return response({
            schemaVersion: 1,
            status: "page",
            turns: PLAN_INSPECTION_TURNS,
            nextCursor: null,
          });
        }
        if (coexistence && request.method === "getRuntimeConfig") {
          const frames = await base.onRequest(value);
          const config = JSON.parse(frames[0] ?? "null");
          return response({
            ...config,
            intervals: {
              ...config.intervals,
              credential_configured:
                this.options.calendarConnected ?? Boolean(this.options.calendar),
            },
          });
        }
        if (
          (this.options.keepsDraftText === true || this.draftAttachments.length > 0) &&
          !coexistence &&
          (request.method === "getChatAttachmentComposer" ||
            request.method === "saveChatAttachmentDraftText")
        ) {
          if (request.method === "saveChatAttachmentDraftText") {
            this.draftText = (request.params as { readonly text: string }).text;
          }
          return response(this.attachmentComposer());
        }
        if (
          request.method === "getChatAttachmentComposer" ||
          (!coexistence && request.method === "saveChatAttachmentDraftText") ||
          request.method === "removeChatAttachment" ||
          request.method === "retryChatAttachment" ||
          request.method === "selectChatAttachmentWorkout" ||
          request.method === "clearChatAttachmentDraft"
        ) {
          return response(emptyAttachmentComposer);
        }
        if (!coexistence && request.method === "getChatQueue")
          return response(this.queueSnapshot());
        if (!coexistence && request.method === "enqueueChatMessage")
          return response(this.enqueue(request.params));
        if (!coexistence && request.method === "resumeChatQueue") {
          await delay(this.options.turnStartDelayMs ?? 0);
          return this.runScriptedCoach();
        }
        if (!coexistence && request.method === "getTranscriptPage") {
          return response({
            schemaVersion: 1,
            status: "page",
            turns: this.transcript,
            nextCursor: null,
          });
        }
        if (request.method === "listArchivedConversations") {
          return response({ schemaVersion: 1, conversations: pastChats, truncated: false });
        }
        if (request.method === "listPlanningRequests") {
          if (this.planningRequestsReadFails) {
            throw new Error("Synthetic Plan request read failure");
          }
          return response({
            deliveries: this.oldPlanRequests,
            planCreation: await this.requireHost().readCard(),
          });
        }
        if (this.planStateReadFails && request.method === "getPlanningReadModel") {
          return response({
            status: "failed",
            error: {
              code: "unavailable",
              message: "Activation could not be saved locally. Your previous Plan is unchanged.",
              retryable: true,
            },
          });
        }
        if (request.method === "getPlanningReadModel") {
          return response(await this.planningReadModel());
        }
        if (request.method === "plan.list") {
          this.planListRequests.push(request);
          if (this.planListReadFails) throw new Error("Synthetic Plan library read failure");
          return response(
            await this.requireHost()["plan.list"](ListPlansParamsSchema.parse(request.params)),
          );
        }
        if (request.method === "plan.close") {
          this.closeRequests.push(request);
          const fail = this.closeFails;
          this.closeFails = false;
          if (fail) {
            await this.requireStore()
              .run(`CREATE TEMP TRIGGER reject_close BEFORE INSERT ON planning_command
WHEN NEW.command_name='plan.close'
BEGIN SELECT RAISE(ABORT, 'Synthetic close ledger failure'); END`);
          }
          try {
            return response(
              await this.requireHost()["plan.close"](
                PlanCloseRpcParamsSchema.parse(request.params),
              ),
            );
          } finally {
            if (fail) await this.requireStore().run("DROP TRIGGER reject_close");
          }
        }
        if (request.method === "sync") {
          this.syncs += 1;
          if (this.syncCapture !== null) await this.syncCapture(this.requireStore());
          if (this.options.syncKicksCalendar === true) void this.calendarDrain?.kick();
          if (this.options.proactiveCards === true) await this.syncProactiveCards();
          const empty = { total: 0, visible: 0, restrictions: [], other: 0 };
          return [
            JSON.stringify({ event: { phase: "started", completed: 0, total: 1 } }),
            JSON.stringify({ event: { phase: "completed", completed: 1, total: 1 } }),
            JSON.stringify({
              schemaVersion: 1,
              published: false,
              referenceSucceeded: !this.syncFails,
              requests: { store: 0, reference: 0, total: 0 },
              droppedActivities: { overall: empty, recent7Days: empty },
            }),
          ];
        }
        if (request.method === "plan.calendar") {
          const params = PlanCalendarRpcParamsSchema.parse(request.params);
          if (params.action === "ftp" && this.ftpReadsHeld !== null) {
            await new Promise<void>((resolve) => this.ftpReadsHeld?.push(resolve));
          }
          return response(await this.calendarOperations()["plan.calendar"](params));
        }
        if (request.method === "plan_change.preview") {
          if (!this.changes) throw new TypeError("Plan Change operations are unavailable");
          return response(
            await this.changes["plan_change.preview"](
              PlanChangePreviewRpcParamsSchema.parse(request.params),
            ),
          );
        }
        if (request.method === "plan_change.apply") {
          const params = PlanChangeApplyRpcParamsSchema.parse(request.params);
          const result = await this.applyChange(params);
          this.changeApplyResponses.push({ params, result });
          return response(result);
        }
        if (request.method === "plan_creation.activate") {
          return response(
            await this.requireHost()["plan_creation.activate"](
              PlanCreationActivateRpcParamsSchema.parse(request.params),
            ),
          );
        }
        if (request.method === "plan_creation.start") {
          return response(
            await this.requireHost()["plan_creation.start"](
              request.params as Parameters<PlanCreationHost["plan_creation.start"]>[0],
            ),
          );
        }
        if (request.method === "plan_creation.answer") {
          return response(
            await this.requireHost()["plan_creation.answer"](
              request.params as Parameters<PlanCreationHost["plan_creation.answer"]>[0],
            ),
          );
        }
        if (request.method === "plan_creation.preview") {
          return response(
            await this.requireHost()["plan_creation.preview"](
              PlanCreationPreviewRpcParamsSchema.parse(request.params),
            ),
          );
        }
        if (request.method === "plan_creation.discard") {
          return response(
            await this.requireHost()["plan_creation.discard"](
              request.params as Parameters<PlanCreationHost["plan_creation.discard"]>[0],
            ),
          );
        }
        return base.onRequest(value);
      },
    };
  }

  async open(): Promise<void> {
    this.store = openSqliteStorage(this.databasePath);
    await runMigrations(this.store, MIGRATIONS);
    const timelineRepository = createCoachTimelineRepository(this.store);
    const store = this.store;
    this.timeline = {
      repository: timelineRepository,
      cards: createCoachCards({
        conversation: await SqliteConversationStore.open({
          repository: timelineRepository,
          timezone: () => "UTC",
          now: () => this.instant,
        }),
        store,
        timezone: () => "UTC",
        now: () => this.instant,
      }),
    };
    this.repository = createPlanCreationRepository(this.store);
    const identity = {
      deviceId: async () => "fixture-device",
      newUlid: () => `${++this.sequence}`.padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: this.instant++, counter: 0 }),
    };
    const calendarConnected = () =>
      this.options.calendarConnected ?? Boolean(this.options.calendar);
    const readFtpAnchor = async (confidence: "manual" | "platform") => {
      const row = await this.requireStore().get(
        "SELECT value, valid_from FROM anchor_history WHERE sport = 'cycling' AND anchor_type = 'ftp' AND confidence = ? AND source = ? ORDER BY valid_from DESC, id DESC LIMIT 1",
        [confidence, confidence === "manual" ? "athlete" : "intervals-icu"],
      );
      return typeof row?.value === "number" && typeof row.valid_from === "number"
        ? { watts: row.value, refreshedAtMs: row.valid_from * 1_000 }
        : null;
    };
    const ftp = createCyclingPlanFtpAdapter({
      readManual: () => readFtpAnchor("manual"),
      readIntervalsFtp: () => readFtpAnchor("platform"),
      readIntervalsEftp: async () => null,
      saveManual: async (watts) => {
        const stamp = identity.hlcStamp();
        await this.requireStore().run(
          "INSERT INTO anchor_history (id, sport, anchor_type, value, unit, valid_from, source, confidence, note, provenance, device_id, hlc_physical_ms, hlc_counter) VALUES (?, 'cycling', 'ftp', ?, 'W', ?, 'athlete', 'manual', NULL, 'manual', 'fixture-device', ?, 0)",
          [identity.newUlid(), watts, Math.floor(stamp.physicalMs / 1_000), stamp.physicalMs],
        );
      },
      refreshIntervals: async () => {},
    });
    this.changes = createPlanChangeOperations({
      translator: this.checker,
      ftp,
      eventSources: { read: () => this.readSyncedEventCandidates() },
      logger: { warn: () => {} },
      store: this.store,
      identity,
      crypto: globalThis.crypto,
      todayDateKey: () =>
        this.options.calendar === undefined ? 19980101 : Number(this.civilDate.replaceAll("-", "")),
      now: () => this.instant,
      calendarConnected: async () => calendarConnected(),
    });
    this.reportingApply = applyReportingIntervals(this.changes["plan_change.apply"], {
      store: this.store,
      calendarConnected,
      todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
      now: () => this.instant,
      changed: () => this.calendarRun(),
      ftp: { athleteId: () => "i1998" },
    });
    this.host = createPlanCreationOperations({
      translator: this.checker,
      store: this.store,
      repository: this.repository,
      identity,
      crypto: globalThis.crypto,
      eventCandidates: createGoalEventCandidateSource({
        eventSources: { read: () => this.readSyncedEventCandidates() },
        today: () => this.civilDate,
      }),
      eventSources: { read: () => this.readSyncedEventCandidates() },
      legacyPlan: async () => this.options.legacy ?? null,
      calendarConnected,
      ftp: { athleteId: () => "i1998" },
      today: () => this.civilDate,
      todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
      now: () => this.instant,
    });
    await this.changes.ready();
    await this.host.ready();
    if (this.options.calendar !== undefined) {
      const drain = createPlanCalendarDrain({
        store: this.store,
        calendar: this.options.calendar,
        calendarConnected,
        identity,
        todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
        now: () => this.instant,
        logger: { warn: () => {} },
        ftp: { athleteId: () => "i1998" },
      });
      this.calendarDrain = drain;
      const host = this.host;
      this.host = {
        ...host,
        "plan_creation.activate": async (input) => {
          const result = await host["plan_creation.activate"](input);
          if (this.options.waitForApprove !== true && typeof result.planId === "string") {
            await this.calendarOperations()["plan.calendar"]({
              action: "approve-weeks",
              planId: result.planId,
              scope: { kind: "first-weeks" },
            });
          }
          void drain.kick();
          return result;
        },
        "plan.close": async (input) => {
          const result = await host["plan.close"](input);
          void drain.kick();
          return result;
        },
      };
    }
  }

  private calendarOperations() {
    const store = this.requireStore();
    if (this.calendar?.store === store) return this.calendar.operations;
    const operations = createPlanCalendarOperations({
      store,
      todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
      calendarConnected: () =>
        this.options.calendarConnected ?? this.options.calendar !== undefined,
      dateKeyOfMs: (ms: number) =>
        Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", "")),
      now: () => this.instant,
      changed: async () => {
        await this.calendarDrain?.kick();
        await this.calendarDrain?.idle();
      },
      drainIdle: async () => {
        await this.calendarDrain?.idle();
      },
      calendar: {
        mirror: this.options.calendar?.mirror ?? NO_CALENDAR,
        rideFile: this.rideFiles.port,
      },
      coachText: this.verdicts,
      ...(this.options.proactiveCards === true ? { cards: this.requireTimeline().cards } : {}),
      ftp: { icu: this.icuFtp.port, athleteId: () => "i1998" },
      refreshFtp: () => this.syncFtp(),
      identity: {
        deviceId: async () => "fixture-device",
        newUlid: () => `${++this.sequence}`.padStart(26, "0"),
        hlcStamp: () => ({ physicalMs: this.instant++, counter: 0 }),
      },
      changes: {
        "plan_change.apply": (request) => this.requireChanges()["plan_change.apply"](request),
        repropose: (request) => this.requireChanges().repropose(request),
      },
    });
    this.calendar = { store, operations };
    return operations;
  }

  private requireTimeline() {
    if (this.timeline === undefined) throw new TypeError("Coach timeline is unavailable");
    return this.timeline;
  }

  private proactiveCards(): ProactiveCards {
    const store = this.requireStore();
    if (this.proactive?.store === store) return this.proactive.cards;
    const cards = createProactiveCards({
      store,
      cards: this.requireTimeline().cards,
      coachText: {
        available: () => true,
        writeMorningCheck: async (facts) => {
          this.morningCheckRequests.push(facts);
          return this.morningCheckReplies.shift() ?? "Ride it as planned and keep it easy.";
        },
        writeWeekReview: async (facts) => {
          this.weekReviewRequests.push(facts);
          return this.weekReviewReplies.shift() ?? "A steady week. Next week builds gently.";
        },
      },
      identity: {
        deviceId: async () => "fixture-device",
        newUlid: () => `${++this.sequence}`.padStart(26, "0"),
        hlcStamp: () => ({ physicalMs: this.instant++, counter: 0 }),
      },
      todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
      dateKeyOfMs: (ms: number) =>
        Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", "")),
      now: () => this.instant,
      timezone: () => "UTC",
      credentialRejected: () => this.credentialRejected,
      rideDebriefsAfterSync: () => this.calendarOperations().afterSync(),
      enabled: true,
      closing: () => false,
    });
    this.proactive = { store, cards };
    return cards;
  }

  private async syncProactiveCards(): Promise<void> {
    const proactive = this.proactiveCards();
    await proactive.afterSync(
      async () => {
        if (!this.syncFails) await this.recordSuccessfulSync();
        return !this.syncFails;
      },
      (good) => good,
    )();
    await proactive.settled();
  }

  async planShape(planId: string) {
    const row = await this.requireStore().get(
      "SELECT start_date_key,week_start_day,total_weeks FROM plan WHERE id=?",
      [planId],
    );
    if (row === undefined) throw new TypeError("Training Plan is unavailable");
    return {
      startDateKey: Number(row.start_date_key),
      weekStartDay: Number(row.week_start_day),
      totalWeeks: Number(row.total_weeks),
    };
  }

  async considerMorningCheck(options: { readonly writerFails?: boolean } = {}): Promise<void> {
    await createMorningChecks({
      store: this.requireStore(),
      cards: this.requireTimeline().cards,
      coachText: {
        available: () => options.writerFails !== true,
        writeMorningCheck: async (facts) => {
          this.morningCheckRequests.push(facts);
          return this.morningCheckReplies.shift() ?? "Ride it as planned and keep it easy.";
        },
      },
      todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
      dateKeyOfMs: (ms: number) =>
        Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", "")),
      now: () => this.instant,
      timezone: () => "UTC",
    }).consider();
  }

  async seedWellness(
    dateKey: number,
    morning: {
      readonly hrvMs?: number;
      readonly sleepS?: number;
      readonly restingHeartRateBpm?: number;
      readonly fitness?: number;
      readonly fatigue?: number;
    },
  ): Promise<void> {
    await this.requireStore().run(
      `INSERT INTO wellness (id, date_key, provenance, source, resting_hr, hrv, sleep_s, fields_json)
       VALUES (?, ?, 'sync', 'intervals-icu', ?, ?, ?, ?)`,
      [
        `wellness-${dateKey}`,
        dateKey,
        morning.restingHeartRateBpm ?? null,
        morning.hrvMs ?? null,
        morning.sleepS ?? null,
        JSON.stringify({
          source: "intervals-icu",
          load: { fitness: morning.fitness ?? null, fatigue: morning.fatigue ?? null },
        }),
      ],
    );
  }

  private requireChanges(): ReturnType<typeof createPlanChangeOperations> {
    if (this.changes === undefined) throw new TypeError("Plan Change operations are unavailable");
    return this.changes;
  }

  async saveWeekDeliverySetting(weekDelivery: "send-each-week" | "approve-each-week") {
    return this.calendarOperations()["plan.calendar"]({ action: "save-settings", weekDelivery });
  }

  async approveFirstWeeks(planId: string) {
    const result = await this.calendarOperations()["plan.calendar"]({
      action: "approve-weeks",
      planId,
      scope: { kind: "first-weeks" },
    });
    await this.calendarRun();
    return result;
  }

  async syncFtp(): Promise<void> {
    const store = this.requireStore();
    await landIcuRideSettings(store, this.icuFtp.settings);
    await checkFtp({
      store,
      icu: this.icuFtp.port,
      tests: createStoredFtpTestResults(store),
      todayDateKey: () => Number(this.civilDate.replaceAll("-", "")),
      now: () => this.instant,
      dateKeyOfMs: (ms: number) =>
        Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", "")),
      newId: () => `${++this.sequence}`.padStart(26, "0"),
      athleteId: () => "i1998",
    });
  }

  holdFtpReads(): () => void {
    this.ftpReadsHeld = [];
    return () => {
      const waiting = this.ftpReadsHeld ?? [];
      this.ftpReadsHeld = null;
      for (const resolve of waiting) resolve();
    };
  }

  async forgetFtpProposal(): Promise<void> {
    await this.requireStore().run("DELETE FROM ftp_proposal_state");
  }

  async landIcuEstimates(dateKeys: readonly number[], watts: number): Promise<void> {
    for (const dateKey of dateKeys) await landIcuEstimate(this.requireStore(), dateKey, watts);
  }

  async calendarIdle(): Promise<void> {
    await this.calendarDrain?.idle();
  }

  async calendarRun(): Promise<void> {
    await this.calendarDrain?.kick();
    await this.calendarDrain?.idle();
  }

  replyNext(reply: CoachReply): void {
    this.nextReply = reply;
  }

  addPastTurn(turn: TranscriptPageTurn): void {
    this.transcript.push(turn);
  }

  attachToDraft(attachment: ChatAttachmentComposerItem): void {
    this.draftAttachments.push(attachment);
  }

  async planningReadModel() {
    return createPlanningReadService({
      store: this.requireStore(),
      timezone: "UTC",
      now: () => Date.parse(`${this.civilDate}T12:00:00.000Z`),
    }).getPlanningReadModel({});
  }

  setCivilDate(date: string): void {
    this.civilDate = date;
    this.instant = Date.parse(`${date}T00:00:00.000Z`);
  }

  setSyncClock(nowMs: number): void {
    this.instant = nowMs;
  }

  advanceClock(ms: number): void {
    this.instant += ms;
  }

  async recordSuccessfulSync(atMs = this.instant): Promise<void> {
    await recordSuccessfulIntervalsSync(this.requireStore(), atMs);
  }

  async landRideStreams(
    providerActivityId: string,
    streams: Parameters<typeof landIcuStreams>[2],
  ): Promise<void> {
    await landIcuStreams(this.requireStore(), providerActivityId, streams);
  }

  async saveWorkoutNote(planWorkoutId: string, text: string): Promise<void> {
    await this.requireStore().run(
      "INSERT INTO plan_workout_note (plan_workout_id,text,saved_at_ms) VALUES (?,?,?)",
      [planWorkoutId, text, this.instant],
    );
  }

  failNextClose(): void {
    this.closeFails = true;
  }

  async failWorkoutNoteSaves(fail: boolean): Promise<void> {
    await this.requireStore().run(
      fail
        ? `CREATE TEMP TRIGGER reject_workout_note BEFORE INSERT ON plan_workout_note
BEGIN SELECT RAISE(ABORT, 'Synthetic note store failure'); END`
        : "DROP TRIGGER reject_workout_note",
    );
  }

  async bumpActivePlanVersion(): Promise<void> {
    await this.requireStore().run("UPDATE planning_plan SET version=version+1 WHERE plan_id=?", [
      activePlanId,
    ]);
  }

  async reopen(): Promise<void> {
    await this.close();
    await this.open();
    void this.calendarDrain?.kick({ reclaimRunning: true });
  }

  async crash(): Promise<void> {
    void Promise.allSettled([this.calendarDrain?.close()]);
    this.calendarDrain = undefined;
    await this.store?.close();
    this.store = undefined;
    this.timeline = undefined;
    this.repository = undefined;
    this.host = undefined;
    this.changes = undefined;
  }

  async close(): Promise<void> {
    await this.calendarDrain?.close();
    this.calendarDrain = undefined;
    await this.store?.close();
    this.store = undefined;
    this.timeline = undefined;
    this.repository = undefined;
    this.host = undefined;
    this.changes = undefined;
  }

  async card(): Promise<PlanCreationCardModel | null> {
    return this.requireHost().readCard();
  }

  async library() {
    return this.requireHost()["plan.list"]({});
  }

  async seedTrainingCreation(
    commitments: Extract<PlanCreationAnswerInput, { kind: "commitments" }>["commitments"] = {
      kind: "none",
    },
    goal: Extract<PlanCreationAnswerInput, { kind: "goal" }>["goal"] = { kind: "fitness" },
    mode: Extract<PlanCreationAnswerInput, { kind: "schedule-mode" }>["mode"] = "fixed",
    ftp: "by-feel" | "ask" = "by-feel",
  ): Promise<PlanCreationCardModel> {
    const host = this.requireHost();
    if (goal.kind === "event-manual")
      this.checker.results.set(goal.name, {
        outcome: "understood",
        title: "Did I read this right?",
        body: "Confirm this event before I use it in your plan.",
        value: { name: goal.name, date: goal.date },
      });
    const started = await host["plan_creation.start"]({ commandId: "seed-training-start" });
    if (started.status !== "started") throw new TypeError("Training seed was not started");
    let card = started.planCreation;
    const answers: PlanCreationAnswerInput[] = [
      { kind: "goal", goal },
      ...(goal.kind === "fitness"
        ? [{ kind: "plan-length", weeks: 4 } satisfies PlanCreationAnswerInput]
        : []),
      { kind: "schedule-mode", mode },
      mode === "fixed"
        ? {
            kind: "availability",
            mode,
            weeklyHoursLimit: 6,
            longestWorkoutHours: 2,
            usableWeekdays: [1, 3, 6],
          }
        : {
            kind: "availability",
            mode,
            weeklyHoursLimit: 6,
            longestWorkoutHours: 2,
          },
      { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
      {
        kind: "commitments",
        commitments,
      },
      { kind: "baseline", baseline: "regular" },
      { kind: "success", success: { kind: "authored", text: "Ride four steady hours" } },
      { kind: "restriction", restriction: { kind: "none" } },
    ];
    for (const [index, answer] of answers.entries()) {
      const answered = await host["plan_creation.answer"]({
        commandId: `seed-training-answer-${index}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer,
      });
      if (answered.status !== "answered") throw new TypeError("Training seed answer was rejected");
      card = answered.planCreation;
      if (
        card.pendingCheck?.state === "ready" &&
        card.pendingCheck.result.outcome === "understood"
      ) {
        const confirmed = await host["plan_creation.answer"]({
          commandId: `seed-training-confirm-${index}`,
          creationId: card.creationId,
          expectedVersion: card.version,
          answer: { kind: "check-action", checkId: card.pendingCheck.checkId, action: "confirm" },
        });
        if (confirmed.status !== "answered")
          throw new TypeError("Training seed confirmation was rejected");
        card = confirmed.planCreation;
      }
    }
    return ftp === "ask" ? card : this.answerFtpByFeel(card);
  }

  async answerFtpByFeel(card: PlanCreationCardModel): Promise<PlanCreationCardModel> {
    const question = card.openQuestion;
    if (question?.kind !== "ftp-question") return card;
    if (!question.options.some((option) => option.choice === "by-feel"))
      throw new TypeError("The FTP question offers no by-feel answer");
    const answered = await this.requireHost()["plan_creation.answer"]({
      commandId: "seed-training-answer-ftp",
      creationId: card.creationId,
      expectedVersion: card.version,
      answer: { kind: "ftp", ftp: { kind: "by-feel" } },
    });
    if (answered.status !== "answered")
      throw new TypeError("Training seed FTP answer was rejected");
    return answered.planCreation;
  }

  async seedLegacyCommitments(text: string): Promise<void> {
    const card = await this.requireHost().readCard();
    if (card === null || this.repository === undefined)
      throw new TypeError("Creation is unavailable");
    const stamp = this.instant++;
    await this.repository.recordAnswer({
      command: {
        commandId: `legacy-commitments-${++this.sequence}`,
        requestDigest: "a".repeat(64),
        nowMs: stamp,
        deviceId: "fixture-device",
        hlcPhysicalMs: stamp,
        hlcCounter: 0,
      },
      creationId: card.creationId,
      expectedVersion: card.version,
      answerId: `${++this.sequence}`.padStart(26, "0"),
      answerKey: "commitments",
      valueJson: JSON.stringify({
        answer: {
          kind: "commitments",
          commitments: { kind: "interpreted", text, rules: [], status: "clarify" },
        },
        source: { kind: "athlete" },
      }),
    });
  }

  async seedActiveTraining(
    options: {
      readonly goal?: "fitness" | "event";
      readonly event?: { readonly name: string; readonly date: string };
      readonly mode?: Extract<PlanCreationAnswerInput, { kind: "schedule-mode" }>["mode"];
    } = {},
  ) {
    const host = this.requireHost();
    await this.requireStore().run(
      "INSERT INTO anchor_history (id, sport, anchor_type, value, unit, valid_from, source, confidence, note, provenance, device_id, hlc_physical_ms, hlc_counter) VALUES (?, 'cycling', 'ftp', 210, 'W', 883612800, 'intervals-icu', 'platform', NULL, 'sync', 'fixture-device', 883612800000, 0)",
      [fixtureId("FTP")],
    );
    const card = await this.seedTrainingCreation(
      { kind: "none" },
      options.goal === "event"
        ? {
            kind: "event-manual",
            name: options.event?.name ?? "Local cycling event",
            date:
              options.event?.date ??
              new Date(Date.parse(`${this.civilDate}T00:00:00.000Z`) + 6 * 86_400_000)
                .toISOString()
                .slice(0, 10),
          }
        : { kind: "fitness" },
      options.mode,
    );
    const previewed = await host["plan_creation.preview"]({
      commandId: "seed-training-preview",
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (previewed.status !== "previewed" || previewed.planCreation.draft === null)
      throw new TypeError("Training seed Draft is unavailable");
    const activated = await host["plan_creation.activate"]({
      commandId: "seed-training-activate",
      incumbent: null,
      creationId: card.creationId,
      expectedVersion: previewed.planCreation.version,
    });
    return { planId: activated.planId, draft: previewed.planCreation.draft };
  }

  async seedActiveTrainingWithManualEvent(
    event: { name?: string; date?: string; role?: SupportingEvent["role"] } = {},
  ) {
    const active = await this.seedActiveTraining();
    if (active.planId === null) throw new TypeError("Training Plan was not activated");
    const date =
      event.date ??
      active.draft.weeks.flatMap((week) => week.workouts).find((workout) => workout.date !== null)
        ?.date;
    if (date === null || date === undefined) throw new TypeError("Training seed has no event date");
    const preview = await this.previewChange({
      commandId: "seed-manual-event-preview",
      planId: active.planId,
      expectedVersion: 1,
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: event.name ?? "Local supporting ride",
        date,
        role: event.role ?? "Training",
      },
    });
    if (preview.status !== "previewed")
      throw new TypeError(
        `Event seed was rejected: ${preview.status === "rejected" ? preview.reason : preview.status}`,
      );
    const applied = await this.applyChange({
      commandId: "seed-manual-event-apply",
      planId: active.planId,
      changeId: preview.change.changeId,
      expectedVersion: 1,
      decision: "apply",
    });
    if (applied.status !== "applied") throw new TypeError("Event seed was not applied");
    const revision = await this.requireStore().get(
      "SELECT snapshot_json FROM plan_revision WHERE plan_id=? ORDER BY revision_number DESC LIMIT 1",
      [active.planId],
    );
    if (typeof revision?.snapshot_json !== "string")
      throw new TypeError("Event revision is unavailable");
    return {
      planId: active.planId,
      draft: PlanCreationDraftSchema.parse(JSON.parse(revision.snapshot_json)),
    };
  }

  async previewChange(params: PlanChangePreviewRpcParams) {
    if (!this.changes) throw new TypeError("Plan Change operations are unavailable");
    return this.changes["plan_change.preview"](params);
  }

  async applyChange(params: PlanChangeApplyRpcParams): Promise<PlanChangeApplyRpcResult> {
    if (!this.reportingApply) throw new TypeError("Plan Change operations are unavailable");
    return this.reportingApply(params);
  }

  async seedPastFtpChange(planId: string, watts: number, expectedVersion = 1) {
    return seedPastFtpChange(this.requireStore(), {
      planId,
      expectedVersion,
      watts,
      todayDateKey: Number(this.civilDate.replaceAll("-", "")),
      nowMs: this.instant++,
      newId: () => `${++this.sequence}`.padStart(26, "0"),
    });
  }

  async seedLibrary(presence: {
    readonly creation: boolean;
    readonly active: boolean;
    readonly closed: boolean;
  }): Promise<void> {
    const store = this.requireStore();
    const insertPlan = async (plan: {
      readonly id: string;
      readonly name: string;
      readonly start: number;
      readonly end: number;
      readonly weekStartDay: number;
      readonly closedAt: number | null;
      readonly reason: "stopped" | "completed" | "legacy-unclassified" | null;
    }) => {
      const updatedAt = plan.closedAt ?? 883_612_800_000;
      await store.run(
        `INSERT INTO plan (
id,origin_id,name,primary_goal,start_date_key,target_date_key,status,kind,total_weeks,
week_start_day,structure_json,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,NULL,?,'Improve fitness',?,?,?,'short_race_preparation',4,?,'{}',850000000000,?,'fixture-device',?,0)`,
        [
          plan.id,
          plan.name,
          plan.start,
          plan.end,
          plan.closedAt === null ? "active" : "ended",
          plan.weekStartDay,
          updatedAt,
          updatedAt,
        ],
      );
      await store.run(
        `INSERT INTO planning_plan (
plan_id,status,version,current_revision_number,activated_at_ms,closed_at_ms,close_reason,close_actor,
updated_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,?,1,1,850000000000,?,?,?,?,'fixture-device',?,0)`,
        [
          plan.id,
          plan.closedAt === null ? "active" : "closed",
          plan.closedAt,
          plan.reason,
          plan.reason === "completed"
            ? "system:plan-completion"
            : plan.reason === "stopped"
              ? "athlete"
              : null,
          updatedAt,
          updatedAt,
        ],
      );
      const dateText = (key: number) => String(key).replace(/^(\d{4})(\d{2})(\d{2})$/u, "$1-$2-$3");
      const start = dateText(plan.start);
      const end = dateText(plan.end);
      const day = (offset: number) =>
        new Date(Date.parse(`${start}T00:00:00.000Z`) + offset * 86_400_000)
          .toISOString()
          .slice(0, 10);
      const snapshot = PlanCreationDraftSchema.parse({
        kind: "draft",
        answeredSummaries: [],
        goal: { kind: "fitness", weeks: 4 },
        mode: "fixed",
        start,
        end,
        spanKind: "Fitness Plan",
        computedWeeks: 4,
        weeks: Array.from({ length: 4 }, (_, index) => ({
          number: index + 1,
          start: day(index * 7),
          end: day(index * 7 + 6),
          workouts: [
            {
              id: `${plan.id}-ride-${index + 1}`,
              name: "Endurance ride",
              kind: "endurance",
              date: day(index * 7),
              minutes: 45,
              pinned: false,
              guidance: "Keep the effort conversational.",
              power: null,
            },
          ],
          notes: [],
        })),
        notes: [],
        guidance: "Build endurance steadily.",
        ftp: null,
        builderId: "fixture",
        builderVersion: "1",
        inputFingerprint: "a".repeat(64),
        outputFingerprint: "b".repeat(64),
      });
      await store.run(
        `INSERT INTO plan_revision (
id,plan_id,revision_number,parent_revision_number,source_kind,source_id,snapshot_json,
fingerprint,created_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,?,1,NULL,'migration',NULL,?,?,?,'fixture-device',?,0)`,
        [
          fixtureId(`R${plan.id.slice(-1)}`),
          plan.id,
          JSON.stringify(snapshot),
          snapshot.outputFingerprint,
          updatedAt,
          updatedAt,
        ],
      );
    };
    if (presence.active) {
      await insertPlan({
        id: activePlanId,
        name: "Active endurance Plan",
        start: 19980101,
        end: 19980128,
        weekStartDay: 4,
        closedAt: null,
        reason: null,
      });
    }
    if (presence.closed) {
      for (const plan of [
        {
          id: closedPlanId,
          name: "Closed base Plan",
          start: 19971001,
          end: 19971028,
          weekStartDay: 3,
          closedAt: 879_292_800_000,
          reason: "stopped",
        },
        {
          id: fixtureId("F"),
          name: "Earlier fitness Plan",
          start: 19970801,
          end: 19970828,
          weekStartDay: 5,
          closedAt: 873_158_400_000,
          reason: "legacy-unclassified",
        },
        {
          id: fixtureId("G"),
          name: "Recent endurance Plan",
          start: 19971101,
          end: 19971128,
          weekStartDay: 6,
          closedAt: 881_971_200_000,
          reason: "completed",
        },
      ] as const)
        await insertPlan(plan);
    }
    if (presence.creation) {
      const started = await this.requireHost()["plan_creation.start"]({
        commandId: "seed-library-creation",
      });
      if (started.status !== "started") throw new TypeError("Plan Creation seed was rejected");
      const answered = await this.requireHost()["plan_creation.answer"]({
        commandId: "seed-library-goal",
        creationId: started.planCreation.creationId,
        expectedVersion: started.planCreation.version,
        answer: { kind: "goal", goal: { kind: "fitness" } },
      });
      if (answered.status !== "answered")
        throw new TypeError("Plan Creation goal seed was rejected");
    }
  }

  async physicalWorkouts(planId: string) {
    const rows = await this.requireStore().all(
      "SELECT id,date_key,structure_json FROM plan_workout WHERE plan_id=? ORDER BY id",
      [planId],
    );
    return rows.map((row) => ({
      id: String(row.id),
      dateKey: row.date_key === null ? null : Number(row.date_key),
      structureJson: String(row.structure_json),
    }));
  }

  async setWorkoutContent(
    planWorkoutId: string,
    content: { readonly blocks: readonly unknown[] },
    minutes: number,
  ): Promise<void> {
    await this.requireStore().run(
      "UPDATE plan_workout SET structure_json=json_set(structure_json,'$.content',json(?),'$.minutes',?) WHERE id=?",
      [JSON.stringify(content), minutes, planWorkoutId],
    );
  }

  async markFtpTestRide(planWorkoutId: string, activityId: string, name: string): Promise<void> {
    const store = this.requireStore();
    await store.run("UPDATE plan_workout SET name=? WHERE id=?", [name, planWorkoutId]);
    await store.run(
      `UPDATE plan_workout_match SET provider_activity_id=(
        SELECT external_id FROM source_record WHERE session_key=? AND source='intervals-icu'
      ) WHERE activity_id=? AND plan_workout_id=?`,
      [activityId, activityId, planWorkoutId],
    );
  }

  async inspectActivation() {
    const store = this.requireStore();
    return {
      plans: await store.all("SELECT * FROM plan ORDER BY id"),
      planningPlans: await store.all("SELECT * FROM planning_plan ORDER BY plan_id"),
      revisions: await store.all("SELECT * FROM plan_revision ORDER BY plan_id,revision_number"),
      creations: await store.all("SELECT * FROM plan_creation ORDER BY id"),
      jobs: await store.all("SELECT * FROM plan_reconciliation_job ORDER BY id"),
      changes: await store.all("SELECT * FROM plan_change ORDER BY id"),
      workouts: await store.all("SELECT * FROM plan_workout ORDER BY id"),
      commands: await store.all(
        "SELECT * FROM planning_command WHERE command_name IN ('plan_creation.activate','plan.close','plan_change.preview','plan_change.apply') ORDER BY created_at_ms,command_id",
      ),
    };
  }

  async setActivationFailure(enabled: boolean): Promise<void> {
    const store = this.requireStore();
    if (enabled) {
      await store.run(`CREATE TRIGGER reject_activation BEFORE INSERT ON planning_command
WHEN NEW.command_name='plan_creation.activate'
BEGIN SELECT RAISE(ABORT, 'Activation could not be saved locally. Your previous Plan is unchanged.'); END`);
    } else {
      await store.run("drop trigger if exists reject_activation");
    }
  }

  async answers(): Promise<readonly StoredPlanCreationAnswerRow[]> {
    return (await this.requireStore().all(
      "SELECT sequence,creation_version,answer_key,scope,value_json FROM plan_creation_answer ORDER BY sequence",
    )) as unknown as readonly StoredPlanCreationAnswerRow[];
  }

  async inspect() {
    const store = this.requireStore();
    return {
      creation: await store.get("SELECT status,version FROM plan_creation"),
      answers: await store.all(
        "SELECT sequence,creation_version,answer_key FROM plan_creation_answer ORDER BY sequence",
      ),
      commands: await store.all(
        "SELECT command_name,status FROM planning_command WHERE command_name IN ('plan_creation.start','plan_creation.answer') ORDER BY created_at_ms,command_id",
      ),
    };
  }

  async inspectDrafts() {
    const store = this.requireStore();
    return {
      creations: await store.all(
        "SELECT id,status,version,current_draft_revision_number FROM plan_creation ORDER BY created_at_ms,id",
      ),
      revisions: await store.all(
        "SELECT * FROM plan_creation_draft_revision ORDER BY creation_id,revision_number",
      ),
      commands: await store.all(
        "SELECT * FROM planning_command WHERE command_name='plan_creation.preview' ORDER BY created_at_ms,command_id",
      ),
    };
  }

  async inspectDiscard() {
    const store = this.requireStore();
    const creations = await store.all(
      "SELECT id,status,version,terminal_at_ms FROM plan_creation ORDER BY created_at_ms,id",
    );
    const answers = await store.all(
      "SELECT id,creation_id,sequence,creation_version,answer_key,value_json FROM plan_creation_answer ORDER BY creation_id,sequence,id",
    );
    return {
      commands: await store.all("SELECT * FROM planning_command ORDER BY command_name,command_id"),
      creations: creations.map((row) => ({
        id: String(row.id),
        status: String(row.status),
        version: Number(row.version),
        terminalAtMs: row.terminal_at_ms === null ? null : Number(row.terminal_at_ms),
      })),
      answers: answers.map((row) => ({
        id: String(row.id),
        creationId: String(row.creation_id),
        sequence: Number(row.sequence),
        creationVersion: Number(row.creation_version),
        answerKey: String(row.answer_key),
        valueJson: String(row.value_json),
      })),
    };
  }

  async seedCalendarRide(ride: {
    readonly key: string;
    readonly dateKey: number;
    readonly name: string;
    readonly movingS: number;
    readonly distanceM: number;
    readonly averageWatts?: number;
    readonly averageHeartRate?: number;
    readonly load?: number;
    readonly rpe?: number;
    readonly subSport?: string;
    readonly source?: string;
    readonly file?: FakeRideFile;
    readonly icu?: {
      readonly ftp?: number;
      readonly weightedWatts?: number;
      readonly heartRateZoneSeconds?: readonly number[];
      readonly zoneTimes?: readonly { readonly id: string; readonly secs: number }[];
      readonly streams?: Parameters<typeof landIcuStreams>[2];
    };
    readonly match?: {
      readonly planId: string;
      readonly planWorkoutId: string;
      readonly decision: "confirmed" | "suggested";
    };
  }): Promise<void> {
    const store = this.requireStore();
    const day = String(ride.dateKey);
    const startUtc = Date.parse(
      `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T08:00:00Z`,
    );
    await store.run(
      "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 0, ?, ?)",
      [ride.key, startUtc / 1000, ride.name, ride.key],
    );
    await store.run(
      `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
        local_date_key, elapsed_s, timer_s, moving_s, distance_m, is_transition)
       VALUES (?, ?, 0, 'cycling', ?, ?, 0, ?, ?, ?, ?, ?, 0)`,
      [
        ride.key,
        ride.key,
        ride.subSport ?? null,
        startUtc / 1000,
        ride.dateKey,
        ride.movingS,
        ride.movingS,
        ride.movingS,
        ride.distanceM,
      ],
    );
    if (ride.averageWatts !== undefined || ride.icu !== undefined) {
      const artifact = `${ride.key.slice(0, 63)}f`;
      const external = `i${ride.key.slice(0, 6)}${ride.dateKey}`;
      const activity = {
        id: external,
        name: ride.name,
        ...(ride.averageWatts === undefined ? {} : { icu_average_watts: ride.averageWatts }),
        ...(ride.averageHeartRate === undefined
          ? {}
          : { average_heartrate: ride.averageHeartRate }),
        ...(ride.load === undefined ? {} : { icu_training_load: ride.load }),
        ...(ride.rpe === undefined ? {} : { icu_rpe: ride.rpe }),
        ...(ride.source === undefined ? {} : { source: ride.source }),
        ...(ride.icu?.ftp === undefined ? {} : { icu_ftp: ride.icu.ftp }),
        ...(ride.icu?.weightedWatts === undefined
          ? {}
          : { icu_weighted_avg_watts: ride.icu.weightedWatts }),
        ...(ride.icu?.heartRateZoneSeconds === undefined
          ? {}
          : { icu_hr_zone_times: [...ride.icu.heartRateZoneSeconds] }),
        ...(ride.icu?.zoneTimes === undefined
          ? {}
          : { icu_zone_times: ride.icu.zoneTimes.map((zone) => ({ ...zone })) }),
        start_date_local: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T08:00:00`,
        type: "Ride",
      };
      await store.run("UPDATE session SET summary_json=? WHERE session_key=?", [
        canonicalJson(activity),
        ride.key,
      ]);
      await store.run(
        `INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,
          archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)`,
        [
          artifact,
          "intervals-icu",
          "activities",
          external,
          "snapshot",
          "d".repeat(64),
          `1998/${artifact}.json.gz`,
          startUtc / 1000,
        ],
      );
      await store.run(
        `INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,
          quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)`,
        [
          `${ride.key.slice(0, 63)}e`,
          ride.key,
          ride.key,
          "intervals-icu",
          external,
          "c".repeat(64),
          1,
          canonicalJson({
            activity,
            concerns: {},
            dedup: { start_utc: startUtc / 1000 },
            schema_version: 1,
          }),
          artifact,
        ],
      );
      this.rideFiles.seed(
        external,
        { startS: startUtc / 1000, movingS: ride.movingS },
        ride.file ?? {},
      );
      if (ride.icu?.streams !== undefined) await landIcuStreams(store, external, ride.icu.streams);
    }
    if (ride.match === undefined) return;
    const decided = ride.match.decision === "confirmed" ? this.instant : null;
    const stored = await createPlanWorkoutMatchRepository(store).observe({
      id: fixtureId(`M${ride.key.slice(0, 4)}`),
      planId: ride.match.planId,
      planWorkoutId: ride.match.planWorkoutId,
      activityId: ride.key,
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision: ride.match.decision,
      activityDateKey: ride.dateKey,
      activitySport: "Ride",
      activityDurationS: ride.movingS,
      observedAtMs: this.instant,
      decidedAtMs: decided,
      deviceId: "fixture-device",
      hlcPhysicalMs: this.instant,
      hlcCounter: 0,
    });
    if (stored === null) throw new TypeError("Calendar ride match was not stored");
  }

  async landIntervalsRideWithFile(activity: IntervalsRideActivity): Promise<string> {
    const store = this.requireStore();
    const node = createNodeImportRuntime({
      archiveDir: join(dirname(this.databasePath), "archive"),
      store,
    });
    const startS = Date.parse(activity.start_date) / 1_000;
    const archiveInstant = { epochSeconds: startS };
    const archive = await node.archive.writeSnapshot(activity, archiveInstant);
    await node.importBatchWithReport({
      files: [],
      platform_records: [
        await mapActivityLanding({ normalized: activity, archiveInstant, archive }),
      ],
    });
    const bytes = fitFile({
      laps: [{ startS, elapsedS: activity.elapsed_time }],
      recordOffsetsS: Array.from(
        { length: Math.floor(activity.elapsed_time / 60) + 1 },
        (_, index) => Math.min(index * 60, activity.elapsed_time),
      ),
    });
    await node.importBatchWithReport({
      files: [{ input_path: `${activity.id}.fit`, readBytes: async () => bytes, ext: "fit" }],
      platform_records: [],
    });
    const row = await store.get(
      "SELECT session_key FROM source_record WHERE source = 'intervals-icu' AND external_id = ?",
      [activity.id],
    );
    if (typeof row?.session_key !== "string") throw new TypeError("The ride did not land");
    return row.session_key;
  }

  async seedUnrelatedPlans(): Promise<void> {
    const store = this.requireStore();
    const existing = await store.get("SELECT count(*) count FROM planning_plan");
    if (existing?.count === 2) return;
    if (existing?.count !== 0) throw new TypeError("Unrelated Plan fixture is incomplete");
    await store.run(
      `INSERT INTO plan (
id,origin_id,name,primary_goal,start_date_key,target_date_key,status,kind,total_weeks,
week_start_day,structure_json,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,NULL,?,?,19980803,19981025,'active','full_plan',12,1,'{}',?,?,?,?,0)`,
      [
        activePlanId,
        "Active endurance Plan",
        "Complete an autumn endurance event",
        883_000_000_000,
        883_200_000_000,
        "fixture-device",
        883_200_000_000,
      ],
    );
    await store.run(
      `INSERT INTO planning_plan (
plan_id,status,version,current_revision_number,activated_at_ms,closed_at_ms,close_reason,close_actor,
updated_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,'active',1,1,883000000000,NULL,NULL,NULL,883200000000,'fixture-device',883200000000,0)`,
      [activePlanId],
    );
    await store.run(
      `INSERT INTO plan (
id,origin_id,name,primary_goal,start_date_key,target_date_key,status,kind,total_weeks,
week_start_day,structure_json,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,NULL,?,?,19980406,19980628,'ended','full_plan',12,1,'{}',?,?,?,?,0)`,
      [
        closedPlanId,
        "Closed base Plan",
        "Build aerobic durability",
        875_000_000_000,
        882_000_000_000,
        "fixture-device",
        882_000_000_000,
      ],
    );
    await store.run(
      `INSERT INTO planning_plan (
plan_id,status,version,current_revision_number,activated_at_ms,closed_at_ms,close_reason,close_actor,
updated_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,'closed',2,1,875000000000,882000000000,'stopped','athlete',882000000000,'fixture-device',882000000000,0)`,
      [closedPlanId],
    );
    await store.run(`INSERT INTO planned_workout (id,date_key,sport,structure_json,provenance,device_id,hlc_physical_ms,hlc_counter)
VALUES ('0000000000000000000000000C',19980714,'cycling','{"durationMinutes":45}','manual','fixture-device',883200000000,0)`);
    await store.run(`INSERT INTO athlete_preference (id,preference_key,value_json,status,version,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
VALUES ('0000000000000000000000000D','weekly-hours','8','active',1,883200000000,883200000000,'fixture-device',883200000000,0)`);
    await store.run(`INSERT INTO training_restriction (id,kind,status,version,start_date_key,end_date_key,confirmed_at_ms,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
VALUES ('0000000000000000000000000E','no-hard-training','active',1,19980713,19980720,883200000000,883200000000,883200000000,'fixture-device',883200000000,0)`);
  }

  async inspectUnrelated() {
    const store = this.requireStore();
    return {
      plans: await store.all("SELECT * FROM plan ORDER BY id"),
      schedule: await store.all("SELECT * FROM planned_workout ORDER BY id"),
      preferences: await store.all("SELECT * FROM athlete_preference ORDER BY id"),
      restrictions: await store.all("SELECT * FROM training_restriction ORDER BY id"),
      activePlans: await store.all(
        "SELECT * FROM planning_plan WHERE status='active' ORDER BY plan_id",
      ),
      closedPlans: await store.all(
        "SELECT * FROM planning_plan WHERE status='closed' ORDER BY plan_id",
      ),
    };
  }

  private queueSnapshot() {
    return { schemaVersion: 1 as const, revision: this.queueRevision, items: this.queue };
  }

  get chatSubmissions(): number {
    return this.queueRevision;
  }

  private attachmentComposer() {
    return this.draftText.length === 0 && this.draftAttachments.length === 0
      ? emptyAttachmentComposer
      : {
          ...emptyAttachmentComposer,
          draft: {
            schemaVersion: 1,
            chatId: "desktop",
            text: this.draftText,
            state: "active",
            updatedAt: completedAt,
            attachments: this.draftAttachments,
          },
        };
  }

  private enqueue(value: unknown) {
    const params = value as {
      readonly submissionId: string;
      readonly text: string;
      readonly attachmentIds?: readonly string[];
    };
    if (!this.queue.some((item) => item.submissionId === params.submissionId)) {
      this.queueRevision += 1;
      this.queue.push({
        queuedMessageId: `queued-${this.queueRevision}`,
        messageId: `message-${this.queueRevision}`,
        submissionId: params.submissionId,
        attachmentIds: params.attachmentIds ?? [],
        text: params.text,
        kind: params.text.trimStart().startsWith("/") ? "slash-command" : "ordinary",
        position: this.queue.length,
        restored: false,
      });
    }
    return this.queueSnapshot();
  }

  private async runScriptedCoach(): Promise<readonly string[]> {
    const queued = this.queue[0];
    if (queued === undefined || this.queue.length !== 1 || queued.kind !== "ordinary") {
      throw new TypeError("Scripted Coach requires one ordinary queued message");
    }
    const turnId = `ordinary-turn-${this.transcript.length + 1}`;
    const reply = this.nextReply ?? { text: ordinaryCoachReply };
    this.nextReply = null;
    const reference = reply.planReference;
    const opened =
      reply.opensPlanCreation === true &&
      (await planCreationPort(this.requireHost(), () => `coach-${turnId}`).open()).status ===
        "opened";
    this.transcript.push({
      turnId,
      completedAt,
      athleteText: queued.text,
      coachText: reply.text,
      ...(reference === undefined ? {} : { planReference: reference }),
    });
    this.queue = [];
    this.queueRevision += 1;
    return [
      JSON.stringify({ type: "turn-start", turnId, chatId: "desktop" }),
      JSON.stringify({ type: "text_delta", turnId, delta: reply.text }),
      ...(reference === undefined
        ? []
        : [JSON.stringify({ type: "plan-reference", turnId, selection: reference })]),
      ...(opened ? [JSON.stringify({ type: "plan-creation-opened", turnId })] : []),
      JSON.stringify({ type: "final-text", turnId, text: reply.text }),
      JSON.stringify({ snapshot: this.queueSnapshot(), response: { text: reply.text } }),
    ];
  }

  private requireStore(): SqlStore & MigratorStore {
    if (this.store === undefined) throw new TypeError("Plan Creation store is closed");
    return this.store;
  }

  private requireHost(): PlanCreationHost {
    if (this.host === undefined) throw new TypeError("Plan Creation host is closed");
    return this.host;
  }
}
