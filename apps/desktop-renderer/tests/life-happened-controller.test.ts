import type {
  ListPlansResult,
  PlanCalendarLifeHappened,
  PlanCalendarRpcResult,
  PlanChangeApplyRpcResult,
  PlanChangeModel,
  PlanChangePreviewResult,
  PlanChangeWorkout,
} from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import type { PlanCalendarRead } from "../src/calendar/grid";
import {
  bannerConfirm,
  calendarPlanChange,
  lifeHappenedReach,
  mainChatLibrary,
  restCards,
  shownOptions,
  todayConfirm,
} from "../src/calendar/life-happened";
import {
  createLifeHappenedController,
  type LifeHappenedState,
} from "../src/calendar/life-happened-controller";
import { PLAN_ID, calendarRead, plan, week, workout, workoutId } from "./calendar-fixture";

const TODAY = 19980107;
const CHANGE = "0".repeat(25) + "C";
const EASY = "0".repeat(25) + "E";
const BASIS = "b".repeat(64);

const view = (extra: Partial<PlanCalendarLifeHappened> = {}): PlanCalendarLifeHappened => ({
  dateKey: TODAY,
  workoutId: "draft-wed",
  planWorkoutId: workoutId(1),
  original: { name: "Endurance ride", durationS: 6_000, kind: "endurance" },
  options: ["only-45-min", "cant-ride", "tired-or-sick"],
  applied: null,
  confirm: false,
  pendingChangeId: null,
  ...extra,
});

function read(extra: Partial<Parameters<typeof plan>[3]> = {}): PlanCalendarRead {
  return calendarRead(
    TODAY,
    plan(19980105, [week(1, 19980105)], [workout(1, TODAY)], {
      version: 4,
      lifeHappened: view(),
      ...extra,
    }),
  );
}

const ride: PlanChangeWorkout = {
  id: "draft-mon",
  name: "Controlled effort",
  kind: "hard",
  date: "1998-01-12",
  minutes: 90,
  pinned: false,
  guidance: "Ride hard",
  power: null,
};

function change(intent: PlanChangeModel["intent"], extra: Partial<PlanChangeModel> = {}) {
  return {
    changeId: CHANGE,
    planId: PLAN_ID,
    baseRevisionNumber: 2,
    status: "pending",
    title: "Change",
    intent,
    diff: [{ workoutId: ride.id, before: ride, after: { ...ride, name: "Easy ride" } }],
    totals: { before: { plan: 90, weeks: [] }, after: { plan: 90, weeks: [] } },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: null,
    undo: null,
    confidence: "High",
    premises: [],
    ...extra,
  } satisfies PlanChangeModel;
}

function library(changes: readonly PlanChangeModel[]): ListPlansResult {
  return {
    calendarConnected: true,
    legacy: null,
    active: null,
    creation: null,
    closed: [],
    pendingChangeCheck: null,
    changesPaused: null,
    changes: [...changes],
  };
}

const keepEasy = change({ kind: "no-hard-training", start: "1998-01-08", end: "1998-01-14" });
const tapOver = change(
  {
    kind: "life-happened",
    date: "1998-01-07",
    workoutId: "draft-wed",
    rule: { kind: "date-duration", minutes: 45 },
  },
  {
    diff: [
      {
        workoutId: "draft-wed",
        before: { ...ride, id: "draft-wed", date: "1998-01-07" },
        after: { ...ride, id: "draft-wed", date: "1998-01-07", minutes: 45 },
        keptEdit: {
          planWorkoutId: workoutId(1),
          basis: BASIS,
          edit: "shortened",
          editedAt: null,
          updated: false,
        },
      },
    ],
  },
);

function held() {
  let release = (): void => undefined;
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until, release };
}

function harness(input: {
  readonly read: PlanCalendarRead;
  readonly library?: ListPlansResult;
  readonly call?: PlanCalendarRpcResult | Error;
  readonly preview?: PlanChangePreviewResult;
  readonly apply?: PlanChangeApplyRpcResult;
  readonly hold?: Promise<void>;
}) {
  const published: LifeHappenedState[] = [];
  const call = vi.fn(async () => {
    await input.hold;
    const reply = input.call ?? {
      status: "life-happened-applied",
      changeId: CHANGE,
      version: 5,
      intervals: "written",
    };
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const preview = vi.fn(async () => {
    await input.hold;
    return input.preview ?? { status: "previewed" as const, change: keepEasy, version: 4 };
  });
  const apply = vi.fn(async () => {
    await input.hold;
    return (
      input.apply ?? {
        status: "applied" as const,
        changeId: CHANGE,
        revisionNumber: 3,
        version: 5,
        intervals: "written" as const,
      }
    );
  });
  const refresh = vi.fn(async () => undefined);
  const controller = createLifeHappenedController({
    call,
    preview,
    apply,
    readCalendar: () => input.read,
    readLibrary: () => input.library ?? library([]),
    newCommandId: () => "command-1",
    refresh,
    publish: (next) => published.push(next),
  });
  return { controller, call, preview, apply, refresh, published, last: () => published.at(-1) };
}

describe("the Life happened controller", () => {
  it("applies a tap at once and refreshes the Calendar and the Plan library", async () => {
    const test = harness({ read: read() });
    test.controller.open("today");
    await test.controller.tap("only-45-min");
    expect(test.call).toHaveBeenCalledExactlyOnceWith({
      action: "life-happened",
      planId: PLAN_ID,
      expectedVersion: 4,
      workoutId: "draft-wed",
      option: "only-45-min",
    });
    expect(test.refresh).toHaveBeenCalledOnce();
    expect(test.published.map(({ busy }) => busy)).toEqual([false, true, false]);
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });

  it("sends Undo as a tap", async () => {
    const test = harness({ read: read() });
    await test.controller.tap("undo");
    expect(test.call).toHaveBeenCalledWith(expect.objectContaining({ option: "undo" }));
  });

  it("keeps the popover open when a tap needs a confirm", async () => {
    const test = harness({
      read: read(),
      call: { status: "life-happened-confirm", changeId: CHANGE },
    });
    test.controller.open("today");
    await test.controller.tap("cant-ride");
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });

  it("says the Plan changed when the host refuses a tap, and that it failed on an error", async () => {
    const refused = harness({
      read: read(),
      call: { status: "refused", reason: "life-happened-unavailable" },
    });
    await refused.controller.tap("cant-ride");
    expect(refused.last()?.error).toBe("changed");
    const failed = harness({ read: read(), call: new Error("offline") });
    await failed.controller.tap("cant-ride");
    expect(failed.last()?.error).toBe("failed");
    expect(failed.refresh).toHaveBeenCalledOnce();
  });

  it("says a tap did not go through when Main Chat's change keeps it from a confirm", async () => {
    const test = harness({
      read: read(),
      call: { status: "refused", reason: "plan-change-refused" },
    });
    test.controller.open("today");
    await test.controller.tap("only-45-min");
    expect(test.last()).toEqual({ open: "today", busy: false, error: "failed" });
  });

  it("ignores a second tap while one is in flight", async () => {
    const test = harness({ read: read() });
    const first = test.controller.tap("only-45-min");
    await test.controller.tap("cant-ride");
    await first;
    expect(test.call).toHaveBeenCalledOnce();
  });

  it("previews Keep it easy for the offered window", async () => {
    const offered = read({
      lifeHappened: view({
        applied: {
          changeId: CHANGE,
          option: "tired-or-sick",
          now: { kind: "rest" },
          intervals: "written",
          undo: true,
          keepEasyOffer: { startDateKey: 19980108, endDateKey: 19980114 },
        },
      }),
    });
    const test = harness({ read: offered });
    await test.controller.keepEasy();
    expect(test.preview).toHaveBeenCalledExactlyOnceWith({
      commandId: "command-1",
      planId: PLAN_ID,
      expectedVersion: 4,
      intent: { kind: "no-hard-training", start: "1998-01-08", end: "1998-01-14" },
    });
  });

  it("approves Keep it easy through plan_change.apply and closes the popover", async () => {
    const pending = read({ lifeHappened: view({ pendingChangeId: CHANGE }) });
    const test = harness({ read: pending, library: library([keepEasy]) });
    test.controller.open("today");
    await test.controller.approve();
    expect(test.apply).toHaveBeenCalledExactlyOnceWith({
      commandId: "command-1",
      planId: PLAN_ID,
      changeId: CHANGE,
      expectedVersion: 4,
      decision: "apply",
    });
    expect(test.call).not.toHaveBeenCalled();
    expect(test.last()).toEqual({ open: "none", busy: false, error: null });
  });

  it("approves a tap over an intervals.icu edit with replace-edits and the rows it showed", async () => {
    const pending = read({ lifeHappened: view({ confirm: true, pendingChangeId: CHANGE }) });
    const test = harness({
      read: pending,
      library: library([tapOver]),
      call: { status: "change-approved", intervals: "written" },
    });
    test.controller.open("today");
    await test.controller.approve();
    expect(test.call).toHaveBeenCalledExactlyOnceWith({
      action: "approve-change",
      planId: PLAN_ID,
      changeId: CHANGE,
      expectedVersion: 4,
      choice: "replace-edits",
      shown: [{ planWorkoutId: workoutId(1), basis: BASIS }],
    });
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });

  it("turns a confirm down with Not now and keeps today's options open", async () => {
    const pending = read({ lifeHappened: view({ confirm: true, pendingChangeId: CHANGE }) });
    const test = harness({
      read: pending,
      library: library([tapOver]),
      apply: { status: "cancelled", changeId: CHANGE, version: 4 },
    });
    test.controller.open("today");
    await test.controller.notNow();
    expect(test.apply).toHaveBeenCalledWith(expect.objectContaining({ decision: "cancel" }));
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });

  it("previews I feel better from the banner, ending the window today", async () => {
    const easy = read({
      lifeHappened: null,
      keepingEasy: {
        startDateKey: 19980108,
        endDateKey: 19980114,
        changeId: EASY,
        pendingChangeId: null,
      },
    });
    const test = harness({ read: easy });
    await test.controller.feelBetter();
    expect(test.published[0]).toEqual({ open: "banner", busy: false, error: null });
    expect(test.preview).toHaveBeenCalledExactlyOnceWith({
      commandId: "command-1",
      planId: PLAN_ID,
      expectedVersion: 4,
      intent: { kind: "end-no-hard-training", changeId: EASY, end: "1998-01-07" },
    });
  });

  it("reopens a pending I feel better without a second preview, and closes after Not now", async () => {
    const feelBetter = change(
      { kind: "end-no-hard-training", changeId: EASY, end: "1998-01-07" },
      { changeId: CHANGE },
    );
    const easy = read({
      lifeHappened: null,
      keepingEasy: {
        startDateKey: 19980108,
        endDateKey: 19980114,
        changeId: EASY,
        pendingChangeId: CHANGE,
      },
    });
    const test = harness({
      read: easy,
      library: library([feelBetter]),
      apply: { status: "cancelled", changeId: CHANGE, version: 4 },
    });
    await test.controller.feelBetter();
    expect(test.preview).not.toHaveBeenCalled();
    await test.controller.notNow();
    expect(test.last()).toEqual({ open: "none", busy: false, error: null });
  });

  it("closes a surface whose projection went away", () => {
    const test = harness({ read: read() });
    test.controller.open("today");
    test.controller.observe(read({ lifeHappened: null }));
    expect(test.last()).toEqual({ open: "none", busy: false, error: null });
  });

  const easing = (pendingChangeId: string | null) =>
    read({
      keepingEasy: {
        startDateKey: 19980108,
        endDateKey: 19980114,
        changeId: EASY,
        pendingChangeId,
      },
    });

  it("leaves the popover the athlete opened alone when Not now on the banner ends", async () => {
    const feelBetter = change(
      { kind: "end-no-hard-training", changeId: EASY, end: "1998-01-07" },
      { changeId: CHANGE },
    );
    const gate = held();
    const test = harness({
      read: easing(CHANGE),
      library: library([feelBetter]),
      apply: { status: "cancelled", changeId: CHANGE, version: 4 },
      hold: gate.until,
    });
    test.controller.open("banner");
    const notNow = test.controller.notNow();
    test.controller.open("today");
    gate.release();
    await notNow;
    expect(test.apply).toHaveBeenCalledOnce();
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });

  it("keeps a failed I feel better preview's error off the popover the athlete opened", async () => {
    const gate = held();
    const test = harness({
      read: easing(null),
      preview: { status: "rejected", reason: "stale-version" },
      hold: gate.until,
    });
    const feelBetter = test.controller.feelBetter();
    test.controller.open("today");
    gate.release();
    await feelBetter;
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });

  it("does not open I feel better while a Today action runs", async () => {
    const gate = held();
    const test = harness({ read: easing(null), hold: gate.until });
    test.controller.open("today");
    const tap = test.controller.tap("cant-ride");
    await test.controller.feelBetter();
    gate.release();
    await tap;
    expect(test.preview).not.toHaveBeenCalled();
    expect(test.last()).toEqual({ open: "today", busy: false, error: null });
  });
});

describe("Life happened projections", () => {
  it("shows the applied option with the remaining ones, in board order", () => {
    expect(
      shownOptions(
        view({
          options: ["only-45-min", "tired-or-sick"],
          applied: {
            changeId: CHANGE,
            option: "cant-ride",
            now: { kind: "rest" },
            intervals: "written",
            undo: true,
            keepEasyOffer: null,
          },
        }),
      ),
    ).toEqual(["only-45-min", "cant-ride", "tired-or-sick"]);
    expect(shownOptions(view({ options: ["cant-ride", "tired-or-sick"] }))).toEqual([
      "cant-ride",
      "tired-or-sick",
    ]);
  });

  it("maps what intervals.icu has to the result line", () => {
    expect(lifeHappenedReach("written")).toBe("sent");
    expect(lifeHappenedReach("written-later-weeks")).toBe("sent");
    expect(lifeHappenedReach("waiting")).toBe("waiting");
    expect(lifeHappenedReach("not-connected")).toBe("plan");
    expect(lifeHappenedReach("later-weeks")).toBe("plan");
    expect(lifeHappenedReach("unchanged")).toBe("plan");
  });

  it("finds today's confirm and the banner's confirm by intent", () => {
    expect(
      todayConfirm(read({ lifeHappened: view({ pendingChangeId: CHANGE }) }), library([keepEasy])),
    ).toMatchObject({ kind: "keep-easy" });
    expect(
      todayConfirm(read({ lifeHappened: view({ pendingChangeId: CHANGE }) }), library([tapOver])),
    ).toMatchObject({ kind: "tap" });
    expect(todayConfirm(read(), library([keepEasy]))).toBeNull();
    expect(
      bannerConfirm(
        read({
          keepingEasy: {
            startDateKey: 19980108,
            endDateKey: 19980114,
            changeId: EASY,
            pendingChangeId: CHANGE,
          },
        }),
        library([keepEasy]),
      ),
    ).toBeNull();
  });

  it("keeps Calendar confirms out of Main Chat but leaves its receipts", () => {
    const weekly = change({ kind: "weekly-duration", hours: 6 }, { changeId: EASY });
    const applied = { ...keepEasy, changeId: "0".repeat(25) + "A", status: "applied" as const };
    expect(calendarPlanChange(keepEasy)).toBe(true);
    expect(calendarPlanChange(weekly)).toBe(false);
    expect(mainChatLibrary(library([keepEasy, weekly, applied]))?.changes).toEqual([
      weekly,
      applied,
    ]);
    const plain = library([weekly]);
    expect(mainChatLibrary(plain)).toBe(plain);
  });

  it("draws a past day the athlete changed as a rest day, but not today's", () => {
    const withWas = read({
      wasPlanned: [
        { dateKey: 19980106, planWorkoutId: null, name: "Endurance ride", durationS: 4_200 },
        { dateKey: TODAY, planWorkoutId: null, name: "Endurance ride", durationS: 6_000 },
        { dateKey: 19980112, planWorkoutId: workoutId(2), name: "Controlled effort", durationS: 1 },
      ],
    });
    expect(restCards(withWas, 19980106, [])).toHaveLength(1);
    expect(restCards(withWas, TODAY, [])).toEqual([]);
    expect(restCards(withWas, 19980112, [workoutId(2)])).toEqual([]);
  });
});
