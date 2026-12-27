import {
  UsageEventPropertySchemas,
  type PlanCalendarRpcResult,
  type SyncRpcResult,
} from "@enduragent/coach-contract";
import type { CoachClientCallOptions } from "@enduragent/coach-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { FTP_PANEL_START } from "../src/activity-review/ftp-controller";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { CALENDAR_START, type CalendarViewState } from "../src/calendar/controller";
import { APPROVE_SHEET_CLOSED, createApproveController } from "../src/calendar/approve-controller";
import { createChangeController, type ChangeDetail } from "../src/calendar/change-controller";
import { createCustomWorkoutController } from "../src/calendar/custom-workout-controller";
import { createDetailsController, DETAILS_SHEET_CLOSED } from "../src/calendar/details-controller";
import { createMoveController, MOVE_DIALOG_CLOSED } from "../src/calendar/move-controller";
import { startMoveBy } from "../src/calendar/move-origin";
import { createWorkoutNoteController, WORKOUT_NOTE_NONE } from "../src/calendar/note-controller";
import { createWorkoutCardController } from "../src/calendar/workout-card-controller";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { createRideImportController, type RideImportTransport } from "../src/ride-import";
import { useEnduragentStore } from "../src/state/store";
import { createManualSyncController } from "../src/training-context/manual-sync";
import { askSyncFrom } from "../src/training-context/sync-asked-from";
import {
  createTrainingExportController,
  IDLE_TRAINING_EXPORT,
} from "../src/training-export/controller";
import { createTrainingSyncCoordinator } from "../src/training-sync";
import { followTrainingUsageEvents } from "../src/usage-events/followers/training";
import { bindUsageRecorder } from "../src/usage-events/record";
import { createTrainingTap } from "../src/usage-events/taps/training";
import type { RendererUsageEvent } from "../src/usage-events/types";
import {
  MONDAY as REVIEW_MONDAY,
  planWorkout,
  ride,
  rideId,
  TODAY as REVIEW_TODAY,
} from "./activity-review-fixture";
import { calendarRead, plan, PLAN_ID, week, workout, workoutId } from "./calendar-fixture";

const MONDAY = 19980112;
const TODAY = 19980113;
const NOTE = "Synthetic note text";
const PRIVATE =
  /[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{64}|\b19\d{6}\b|\d{4}-\d{2}-\d{2}|Synthetic|Endurance|Road ride|\.fit"|\//u;

let events: RendererUsageEvent[] = [];
const recorder = { record: (event: RendererUsageEvent) => void events.push(event) };
const sent = (name: string) => events.filter((event) => event.name === name);
const refused: PlanCalendarRpcResult = { status: "refused", reason: "plan-change-refused" };

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

beforeEach(() => {
  events = [];
  bindUsageRecorder(recorder);
});

afterEach(() => {
  bindUsageRecorder(null);
  for (const event of events) {
    const properties = "properties" in event ? event.properties : {};
    const parsed = UsageEventPropertySchemas[event.name].safeParse(properties);
    expect(parsed.success, JSON.stringify(event)).toBe(true);
    expect(JSON.stringify(event)).not.toMatch(PRIVATE);
  }
});

describe("workout_moved", () => {
  function mover(result: () => Promise<PlanCalendarRpcResult>) {
    return createMoveController({ call: result, refresh: vi.fn(), publish: vi.fn() });
  }

  it("says how the move started and that it finished", async () => {
    const move = mover(async () => ({ status: "moved" }) as PlanCalendarRpcResult);
    startMoveBy("drag", () => move.request(PLAN_ID, workoutId(1), 19980116, true));
    move.request(PLAN_ID, workoutId(1), 19980117, true);
    await move.confirm(true);
    move.cancel();
    expect(events).toEqual([
      { name: "workout_moved", properties: { how: "drag", swap: "yes", result: "moved" } },
    ]);
  });

  it("does not count a failed move as canceled when the dialog closes", async () => {
    const move = mover(async () => refused);
    startMoveBy("button", () => move.request(PLAN_ID, workoutId(1), 19980116, false));
    await move.confirm(false);
    move.cancel();
    move.cancel();
    expect(events).toEqual([
      { name: "workout_moved", properties: { how: "button", swap: "no", result: "failed" } },
    ]);
  });

  it("counts a call that throws as failed, and closing before confirming as canceled", async () => {
    const move = mover(() => Promise.reject(new Error("offline")));
    startMoveBy("drag", () => move.request(PLAN_ID, workoutId(1), 19980116, false));
    await move.confirm(false);
    move.cancel();
    startMoveBy("button", () => move.request(PLAN_ID, workoutId(1), 19980116, false));
    move.cancel();
    expect(events).toEqual([
      { name: "workout_moved", properties: { how: "drag", swap: "no", result: "failed" } },
      { name: "workout_moved", properties: { how: "button", swap: "no", result: "canceled" } },
    ]);
  });
});

describe("intervals_change_resolved", () => {
  const detail = {
    status: "change-detail",
    planWorkoutId: workoutId(1),
    change: "moved",
    basis: "basis",
  } as unknown as ChangeDetail;

  it.each([
    ["keep", "kept", "keep"],
    ["put-back", "put-back", "put-back"],
  ] as const)("records %s when the coach settled it", async (choice, outcome, recorded) => {
    const change = createChangeController({
      call: async (request) =>
        request.action === "change-detail" ? detail : { status: "change-resolved", outcome },
      refresh: vi.fn(),
      planChanged: vi.fn(),
      publish: vi.fn(),
    });
    await change.open(PLAN_ID, workoutId(1));
    await (choice === "keep" ? change.keep() : change.putBack());
    expect(events).toEqual([
      { name: "intervals_change_resolved", properties: { change: "moved", choice: recorded } },
    ]);
  });

  it.each([{ status: "change-resolved", outcome: "refreshed" }, refused] as const)(
    "stays quiet when nothing was settled",
    async (result) => {
      const change = createChangeController({
        call: async (request) => (request.action === "change-detail" ? detail : result),
        refresh: vi.fn(),
        planChanged: vi.fn(),
        publish: vi.fn(),
      });
      await change.open(PLAN_ID, workoutId(1));
      await change.keep();
      change.close();
      expect(events).toEqual([]);
    },
  );
});

describe("weeks review", () => {
  function waiting(replacing = false) {
    const read = calendarRead(
      TODAY,
      plan(
        MONDAY,
        [week(1, MONDAY, { status: { kind: "waiting-for-first-approve" } })],
        [
          workout(1, 19980114, { copy: { kind: "plan-only" } }),
          workout(2, 19980116, { copy: { kind: "plan-only" } }),
        ],
      ),
    );
    if (!replacing) return read;
    return {
      ...read,
      replacing: {
        cleanup: "held",
        planName: "Synthetic base",
        removes: [{ dateKey: 19980115 }],
        athleteChanges: [],
        staysToday: [],
      } as unknown as NonNullable<typeof read.replacing>,
    };
  }

  function approver(approve: () => Promise<PlanCalendarRpcResult>) {
    return createApproveController({
      approve,
      readStartFtp: async () => ({ status: "start-ftp", startFtp: null }),
      sendAgain: async () => ({ status: "sending" }),
      leftRemoval: vi.fn(),
      libraryChanged: vi.fn(),
      refresh: vi.fn(),
      later: () => () => undefined,
      publish: vi.fn(),
    });
  }

  it("records an automatic opening once and an approval that set FTP", async () => {
    const approve = approver(async () => ({
      status: "approved",
      weeks: [1],
      startFtp: { kind: "sets", watts: 240 },
    }));
    approve.observe(waiting(), "idle");
    approve.observe(waiting(), "idle");
    await approve.approve();
    approve.notNow();
    expect(events).toEqual([
      { name: "weeks_review_opened", properties: { scope: "first-weeks", trigger: "auto" } },
      {
        name: "weeks_review_finished",
        properties: { result: "approved", workout_count: 2, ftp: "set" },
      },
    ]);
  });

  it("records not now, then a replacement opened with the button", () => {
    const approve = approver(async () => refused);
    approve.observe(waiting(true), "idle");
    approve.notNow();
    approve.open({ kind: "first-weeks" });
    expect(events).toEqual([
      { name: "weeks_review_opened", properties: { scope: "replacement", trigger: "auto" } },
      {
        name: "weeks_review_finished",
        properties: { result: "not-now", workout_count: 2, ftp: "none" },
      },
      { name: "weeks_review_opened", properties: { scope: "replacement", trigger: "button" } },
    ]);
  });

  it.each([() => Promise.reject(new Error("offline")), async () => refused])(
    "records a failure and does not add not-now to it",
    async (call) => {
      const approve = approver(call);
      approve.observe(waiting(), "idle");
      await approve.approve();
      approve.notNow();
      expect(sent("weeks_review_finished")).toEqual([
        {
          name: "weeks_review_finished",
          properties: { result: "failed", workout_count: 2, ftp: "none" },
        },
      ]);
    },
  );

  it("records FTP as skipped when the athlete sends the weeks by feel", async () => {
    const results: PlanCalendarRpcResult[] = [
      { status: "ftp-not-set", cause: "unavailable" } as unknown as PlanCalendarRpcResult,
      { status: "approved", weeks: [1], startFtp: { kind: "sets", watts: 240 } },
    ];
    const approve = approver(async () => results.shift() ?? refused);
    approve.observe({ ...waiting(), startFtp: { kind: "sets", watts: 240 } }, "idle");
    await approve.approve();
    await approve.sendByFeel();
    expect(sent("weeks_review_finished").map((event) => event.properties)).toEqual([
      { result: "failed", workout_count: 2, ftp: "none" },
      { result: "approved", workout_count: 2, ftp: "skipped" },
    ]);
  });
});

describe("plan_ended", () => {
  const details = {
    status: "plan-details",
    planId: PLAN_ID,
    version: 1,
    ending: { removes: [], staysToday: [], athleteChanges: [{ tick: { kind: "synthetic" } }] },
  } as unknown as PlanCalendarRpcResult;

  function ender(closed: boolean) {
    return createDetailsController({
      call: async (request) =>
        request.action === "plan-details"
          ? details
          : ({ status: "end-choice-saved" } as PlanCalendarRpcResult),
      closePlan: async () =>
        (closed ? { status: "closed" } : { status: "refused", reason: "stale" }) as never,
      newCommandId: () => "command",
      ended: vi.fn(),
      publish: vi.fn(),
    });
  }

  it.each([
    [true, "yes"],
    [false, "no"],
  ] as const)("records a Plan that ended, removed changes %s", async (remove, recorded) => {
    const controller = ender(true);
    await controller.open(PLAN_ID);
    controller.startEnd();
    controller.setRemoveChanges(remove);
    await controller.confirmEnd();
    expect(events).toEqual([{ name: "plan_ended", properties: { removed_changes: recorded } }]);
  });

  it("records nothing when the Plan did not end", async () => {
    const controller = ender(false);
    await controller.open(PLAN_ID);
    controller.startEnd();
    await controller.confirmEnd();
    expect(events).toEqual([]);
  });
});

describe("notes and asking the coach", () => {
  it("counts one saved note however often one editing session saves", async () => {
    let failing = false;
    const note = createWorkoutNoteController({
      save: async ({ note: text }) => {
        if (failing) throw new Error("offline");
        return {
          status: "workout-note",
          planWorkoutId: workoutId(1),
          note: { text },
          noteEditable: true,
        } as unknown as PlanCalendarRpcResult;
      },
      saved: vi.fn(),
      refresh: vi.fn(),
      later: () => () => undefined,
      publish: vi.fn(),
    });
    note.sheetOpen(workoutId(1));
    failing = true;
    note.type(PLAN_ID, workoutId(1), NOTE);
    note.blur();
    await flush();
    expect(events).toEqual([]);
    failing = false;
    for (const text of [`${NOTE} 1`, `${NOTE} 2`]) {
      note.type(PLAN_ID, workoutId(1), text);
      note.blur();
      await flush();
    }
    expect(events).toEqual([{ name: "note_saved", properties: { on: "workout" } }]);
    note.sheetOpen(null);
    note.sheetOpen(workoutId(1));
    note.type(PLAN_ID, workoutId(1), NOTE);
    note.blur();
    await flush();
    expect(events).toHaveLength(2);
    note.dispose();
  });

  it("says which sheet asked the coach, and nothing when no sheet is open", () => {
    const card = createWorkoutCardController({
      prefillComposer: vi.fn(),
      openChangeInChat: vi.fn(),
      publish: vi.fn(),
    });
    card.askCoach(NOTE);
    card.open(PLAN_ID, workoutId(1));
    card.askCoach(NOTE);
    const custom = createCustomWorkoutController({
      call: async () => ({ status: "refused", reason: "gone" }) as never,
      find: () => undefined,
      customSeq: () => 0,
      opened: vi.fn(),
      refresh: vi.fn(),
      askInChat: vi.fn(),
      publish: vi.fn(),
    });
    custom.askCoach(NOTE);
    custom.open(1);
    custom.askCoach(NOTE);
    expect(events).toEqual([
      { name: "ask_coach_opened", properties: { from: "workout" } },
      { name: "ask_coach_opened", properties: { from: "custom-workout" } },
    ]);
  });
});

describe("files in and out", () => {
  it.each([
    [{ status: "saved", byteLength: 10 }, "saved"],
    [{ status: "cancelled" }, "canceled"],
    [{ status: "refused", reason: "network" }, "failed"],
  ] as const)("records a workout export as %j", async (result, recorded) => {
    const controller = createTrainingExportController({
      transport: { exportTrainingFile: async () => result },
      view: { render: vi.fn() },
    });
    await controller.exportWorkoutArchive({
      oldest: "1998-01-12",
      newest: "1998-01-12",
      format: "erg",
    });
    await controller.exportActivity({
      canonicalActivityId: rideId("a"),
      localDate: "1998-01-12",
      format: "fit",
    });
    expect(events).toEqual([
      { name: "workouts_exported", properties: { format: "erg", result: recorded } },
    ]);
  });

  it("records an export whose call throws as failed", async () => {
    const controller = createTrainingExportController({
      transport: { exportTrainingFile: () => Promise.reject(new Error("offline")) },
      view: { render: vi.fn() },
    });
    await controller.exportWorkoutArchive({
      oldest: "1998-01-12",
      newest: "1998-01-12",
      format: "zwo",
    });
    expect(events).toEqual([
      { name: "workouts_exported", properties: { format: "zwo", result: "failed" } },
    ]);
  });

  it("tells chosen ride files from dropped ones, and a canceled chooser", async () => {
    const imported = {
      schemaVersion: 2,
      files: { total: 1, imported: 1, quarantined: 0 },
      changes: {
        rawFilesInserted: 1,
        sourceRecordsInserted: 1,
        sourceRecordsUpdated: 0,
        relinkedSourceRecords: 0,
      },
      publication: { scope: "activities-and-streams", status: "available" },
    } as const;
    const chosen: string[][] = [["/synthetic/one.fit"], []];
    const transport: RideImportTransport = {
      chooseImportFiles: async () => chosen.shift() ?? [],
      importFiles: vi
        .fn<RideImportTransport["importFiles"]>()
        .mockResolvedValueOnce(imported)
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(imported),
    };
    const rides = createRideImportController(transport);
    await rides.chooseAndImport("resident");
    await rides.importPaths("resident", ["/synthetic/two.fit"]);
    rides.holdPaths("onboarding", ["/synthetic/three.fit"]);
    await rides.importHeld();
    await rides.chooseAndImport("resident");
    expect(events.map((event) => event.properties)).toEqual([
      { how: "button", result: "imported" },
      { how: "drop", result: "failed" },
      { how: "drop", result: "imported" },
      { how: "button", result: "canceled" },
    ]);
  });
});

describe("training tap", () => {
  const tap = () => createTrainingTap(recorder);
  const ok = (result: Record<string, unknown>) => ({ status: "fulfilled", result }) as const;

  it.each(["confirm", "extra", "rematch"] as const)("records a ride match %s", (kind) => {
    const request = {
      action: "decide-ride",
      activityId: rideId("a"),
      decision: kind === "extra" ? { kind } : { kind, planWorkoutId: workoutId(1) },
    };
    tap()("plan.calendar", request, ok({ status: "ride" }));
    tap()("plan.calendar", request, ok({ status: "refused" }));
    tap()("plan.calendar", request, { status: "rejected" });
    expect(events).toEqual([{ name: "ride_match_decided", properties: { decision: kind } }]);
  });

  it("records only a verdict the athlete asked for again", () => {
    const request = { action: "write-verdict", activityId: rideId("a") };
    tap()("plan.calendar", { ...request, event: "opens" }, ok({ status: "review" }));
    tap()("plan.calendar", { ...request, event: "asks-again" }, ok({ status: "review" }));
    expect(events).toEqual([{ name: "verdict_rewrite_requested" }]);
  });

  it.each([
    ["use", "none", 1],
    ["confirm", "written", 1],
    ["confirm", "changed", 0],
    ["confirm", "unavailable", 0],
    ["confirm", "not-allowed", 0],
    ["keep", "refused", 0],
  ] as const)("records FTP answer %s with outcome %s %i time(s)", (answer, outcome, times) => {
    tap()("plan.calendar", { action: "ftp-answer", answer }, ok({ status: "ftp", outcome }));
    expect(events).toEqual(
      Array.from({ length: times }, () => ({
        name: "ftp_proposal_answered",
        properties: { answer },
      })),
    );
  });

  it("records a saved ride note and a settled custom workout", () => {
    const record = tap();
    record("plan.calendar", { action: "save-note", note: NOTE }, ok({ status: "review" }));
    record("plan.calendar", { action: "save-note", note: NOTE }, { status: "rejected" });
    record("custom_workouts", { action: "keep", eventId: 1 }, ok({ status: "kept" }));
    record("custom_workouts", { action: "keep", eventId: 1 }, ok({ status: "changed" }));
    record("custom_workouts", { action: "restore", eventId: 1 }, ok({ status: "restored" }));
    record("custom_workouts", { action: "read" }, ok({ status: "read" }));
    expect(events).toEqual([
      { name: "note_saved", properties: { on: "ride" } },
      { name: "custom_workout_decided", properties: { decision: "keep" } },
      { name: "custom_workout_decided", properties: { decision: "restore" } },
    ]);
  });
});

const quietPage = {
  activityReview: ACTIVITY_REVIEW_START,
  calendar: CALENDAR_START,
  calendarApproval: APPROVE_SHEET_CLOSED,
  calendarDetails: DETAILS_SHEET_CLOSED,
  calendarMove: MOVE_DIALOG_CLOSED,
  calendarWorkout: { kind: "closed" },
  calendarWorkoutNote: WORKOUT_NOTE_NONE,
  ftpPanel: FTP_PANEL_START,
  intervalsSignInRejected: false,
  rideReview: RIDE_REVIEW_NONE,
  trainingExport: IDLE_TRAINING_EXPORT,
} as const;

function readyCalendar(
  refresh: "idle" | "refreshing" | "failed" = "idle",
): Extract<CalendarViewState, { kind: "ready" }> {
  return {
    kind: "ready",
    read: calendarRead(TODAY, plan(MONDAY, [week(1, MONDAY)], [workout(1, 19980114)])),
    range: { firstRowStart: MONDAY, rowCount: 1 },
    refresh,
  };
}

describe("training follower", () => {
  const start = useEnduragentStore.getState();
  let stop = (): void => undefined;

  const show = (state: Partial<ReturnType<typeof useEnduragentStore.getState>>) =>
    useEnduragentStore.setState(state);
  const errors = () =>
    events.flatMap((event) => (event.name === "error_shown" ? [event.properties.where] : []));

  beforeEach(() => {
    show({
      ...quietPage,
      activeView: "calendar",
    });
    stop = followTrainingUsageEvents(useEnduragentStore, recorder);
  });

  afterEach(() => {
    stop();
    useEnduragentStore.setState(start, true);
  });

  it("counts opening Plan details once while they load", () => {
    show({ calendar: readyCalendar() });
    show({ calendarDetails: { kind: "loading", planId: PLAN_ID } });
    show({ calendarDetails: { kind: "unavailable", planId: PLAN_ID } });
    expect(sent("plan_details_opened")).toHaveLength(1);
    expect(errors()).toEqual(["calendar.plan-details-failed"]);
  });

  it("counts a failed refresh once through repeated tries, and again after it recovered", () => {
    for (const refresh of ["failed", "refreshing", "failed", "refreshing", "idle", "failed"]) {
      show({ calendar: readyCalendar(refresh as "failed") });
    }
    expect(errors()).toEqual(["calendar.refresh-failed", "calendar.refresh-failed"]);
  });

  it("ignores an error on a page the athlete is not looking at until they open it", () => {
    show({ activeView: "chat", calendar: { kind: "unavailable", range: null } });
    expect(errors()).toEqual([]);
    show({ activeView: "calendar" });
    expect(errors()).toEqual(["calendar.unavailable"]);
  });

  it("counts a failed autosave once while the athlete keeps typing", () => {
    const editing = { kind: "editing", planId: PLAN_ID, workoutId: workoutId(1), text: NOTE };
    show({
      calendar: readyCalendar(),
      calendarWorkout: { kind: "open", planId: PLAN_ID, workoutId: workoutId(1) },
    });
    for (const status of ["saving", "failed", "saving", "failed"]) {
      show({ calendarWorkoutNote: { ...editing, status } as never });
    }
    expect(errors()).toEqual(["calendar.note-failed"]);
  });

  it("counts each failed move and each refused export the athlete sees", () => {
    const target = { planId: PLAN_ID, workoutId: workoutId(1), toDateKey: 19980116, swap: false };
    show({ calendar: readyCalendar() });
    show({ calendarMove: { kind: "failed", reason: "unavailable", ...target } });
    show({ calendarMove: { kind: "moving", ...target } });
    show({ calendarMove: { kind: "failed", reason: "unavailable", ...target } });
    show({ calendarMove: MOVE_DIALOG_CLOSED });
    const failed = { status: "refused", target: "workout-archive", reason: "network" } as const;
    show({ trainingExport: failed });
    show({ calendarWorkout: { kind: "open", planId: PLAN_ID, workoutId: workoutId(1) } });
    expect(errors()).toEqual(["calendar.move-failed", "calendar.move-failed"]);
    show({ trainingExport: { ...failed } });
    expect(errors().at(-1)).toBe("export.failed");
  });

  it("counts Activity review errors only with a ride on screen", () => {
    const read = {
      status: "rides",
      todayDateKey: REVIEW_TODAY,
      rides: [ride("a", REVIEW_MONDAY, { otherWorkouts: [planWorkout(1, REVIEW_MONDAY, "x")] })],
      nextWorkout: null,
    } as never;
    const ready = {
      kind: "ready",
      read,
      selectedId: null,
      refresh: "idle",
      choices: "closed",
      saving: "idle",
    } as const;
    show({ activeView: "activity-review", sync: { ...start.sync, failedAtMs: 1 } });
    expect(errors()).toEqual([]);
    show({ activityReview: ready });
    show({ activityReview: { ...ready, saving: "refused" } });
    show({ rideReview: { kind: "unavailable", activityId: rideId("a") } });
    show({ ftpPanel: { kind: "unavailable", open: true } });
    expect(errors()).toEqual([
      "review.sync-failed",
      "review.match-failed",
      "review.verdict-failed",
      "review.ftp-failed",
    ]);
  });

  describe("sync_finished", () => {
    const published: SyncRpcResult = {
      schemaVersion: 1,
      published: true,
      referenceSucceeded: true,
      requests: { store: 1, reference: 1, total: 2 },
      droppedActivities: {
        overall: { total: 0, visible: 0, restrictions: [], other: 0 },
        recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
      },
    };

    function syncing(...results: SyncRpcResult[]) {
      const call = async (_method: string, _params: unknown, given: unknown) => {
        const options = given as CoachClientCallOptions<"sync">;
        const result = results.shift() ?? published;
        const progress = (phase: "started" | "completed", completed: number) =>
          options.onNotificationEnvelope?.({
            jsonrpc: "2.0",
            method: "coach.operationProgress",
            params: { requestId: 1, requestMethod: "sync", event: { phase, completed, total: 1 } },
          });
        progress("started", 0);
        progress("completed", 1);
        options.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result });
        return result;
      };
      const client = { handshake: {}, call } as unknown as DesktopCoachClient;
      const clients: DesktopCoachClientProvider = {
        getClient: async () => client,
        reconnect: async () => client,
        onConnectionOpen: () => () => undefined,
        close: async () => undefined,
      };
      const coordinator = createTrainingSyncCoordinator({
        clients,
        refreshTrainingContext: async () => undefined,
      });
      const manual = createManualSyncController({
        coordinator,
        view: { render: vi.fn(), restoreKeyboardFocus: vi.fn() },
      });
      return { coordinator, manual };
    }
    const failed: SyncRpcResult = { ...published, published: false, referenceSucceeded: false };

    it("names what asked for each sync", async () => {
      const { coordinator, manual } = syncing();
      await coordinator.request();
      await manual.activate("pointer");
      await flush();
      let review = Promise.resolve();
      askSyncFrom("activity-review", () => {
        review = manual.activate("pointer");
      });
      await review;
      await coordinator.request({ quiet: true });
      expect(events.map((event) => event.properties)).toEqual([
        { trigger: "auto", result: "synced" },
        { trigger: "sidebar", result: "synced" },
        { trigger: "activity-review", result: "synced" },
        { trigger: "auto", result: "synced" },
      ]);
    });

    it("counts a sync once when several places join it, under what started it", async () => {
      const { coordinator, manual } = syncing();
      const first = coordinator.request();
      await Promise.all([first, coordinator.request(), manual.activate("pointer")]);
      expect(events.map((event) => event.properties)).toEqual([
        { trigger: "auto", result: "synced" },
      ]);
    });

    it("counts a quiet failure, and says when Intervals.icu needs a new sign-in", async () => {
      const { coordinator } = syncing(failed, failed);
      await coordinator.request({ quiet: true });
      const { onboarding } = useEnduragentStore.getState();
      show({
        intervalsSignInRejected: true,
        onboarding: {
          ...onboarding,
          wizard: {
            ...onboarding.wizard,
            credentialStatus: {
              ...onboarding.wizard.credentialStatus,
              "intervals-icu": "configured",
            },
          },
        },
      });
      await coordinator.request();
      expect(sent("sync_finished").map((event) => event.properties)).toEqual([
        { trigger: "auto", result: "failed" },
        { trigger: "auto", result: "sign-in-needed" },
      ]);
    });

    it.each([
      { ...published, backfill: "skipped-no-credential" },
      { ...published, referenceSucceeded: false, backfill: "skipped-no-credential" },
      { ...failed, backfill: "skipped-no-credential" },
      { ...failed, backfill: "pending-verification" },
    ] as const)("sends nothing when no usable sign-in let a sync start", async (result) => {
      const { coordinator } = syncing(result);
      await coordinator.request();
      expect(sent("sync_finished")).toEqual([]);
      await coordinator.request();
      expect(sent("sync_finished")).toHaveLength(1);
    });
  });
});
