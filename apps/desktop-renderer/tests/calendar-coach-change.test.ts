import type {
  ListPlansResult,
  PlanCalendarRpcResult,
  PlanChangeModel,
  PlanChangeWorkout,
} from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { createCoachChangeController } from "../src/calendar/coach-change-controller";
import { EMPTY_PLAN_CHANGE_SURFACE, type PlanChangeSurfaceState } from "../src/state/chat-slice";

const PLAN = "0".repeat(25) + "P";
const CHANGE = "0".repeat(25) + "C";
const KEPT = "0".repeat(24) + "11";
const BASIS = "b".repeat(64);

const saturday: PlanChangeWorkout = {
  id: "draft-saturday",
  name: "Long endurance",
  kind: "endurance",
  date: "1998-08-29",
  minutes: 135,
  pinned: false,
  guidance: "Ride steadily",
  power: null,
};
const wednesday: PlanChangeWorkout = {
  ...saturday,
  id: "draft-wednesday",
  name: "Over-unders",
  date: "1998-08-26",
  minutes: 80,
};

const pending: PlanChangeModel = {
  changeId: CHANGE,
  planId: PLAN,
  baseRevisionNumber: 2,
  status: "pending",
  title: "Limit weekday duration",
  intent: { kind: "weekday-duration", day: 6, minutes: 120 },
  diff: [
    { workoutId: wednesday.id, before: wednesday, after: { ...wednesday, minutes: 74 } },
    {
      workoutId: saturday.id,
      before: saturday,
      after: { ...saturday, minutes: 120 },
      keptEdit: {
        planWorkoutId: KEPT,
        basis: BASIS,
        edit: "shortened",
        editedAt: "1998-08-21T12:00:00.000+00:00",
        updated: false,
      },
    },
  ],
  totals: {
    before: { plan: 215, weeks: [{ number: 7, minutes: 215 }] },
    after: { plan: 194, weeks: [{ number: 7, minutes: 194 }] },
  },
  supersedes: null,
  supersededBy: null,
  resultRevisionNumber: null,
  undo: null,
  confidence: "Moderate confidence.",
  premises: [],
};

const library: ListPlansResult = {
  calendarConnected: true,
  legacy: null,
  active: {
    supportingEventCandidates: [],
    planId: PLAN,
    version: 3,
    name: "Build steady power",
    start: "1998-07-13",
    end: "1998-09-06",
    weeks: 8,
    status: "active",
    closeReason: null,
    closedAt: null,
    activatedAt: "1998-07-13",
    todayChoice: null,
    calendar: { status: "pending", window: null, currentThrough: null, error: null },
    creationId: null,
  },
  creation: null,
  closed: [],
  pendingChangeCheck: null,
  changesPaused: null,
  changes: [pending],
};

function harness(reply: PlanCalendarRpcResult | Error, surface = EMPTY_PLAN_CHANGE_SURFACE) {
  let state: PlanChangeSurfaceState = surface;
  const published: PlanChangeSurfaceState[] = [];
  const call = vi.fn(async () => {
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const libraryChanged = vi.fn(async () => undefined);
  const calendarChanged = vi.fn();
  const controller = createCoachChangeController({
    call,
    readLibrary: () => library,
    readSurface: () => state,
    publish: (next) => {
      state = next;
      published.push(next);
    },
    libraryChanged,
    calendarChanged,
  });
  return { controller, call, libraryChanged, calendarChanged, published, state: () => state };
}

describe("approving a coach change over a kept intervals.icu edit", () => {
  it("sends the rows it showed, then refreshes the Plan and the Calendar on success", async () => {
    const test = harness({ status: "change-approved", intervals: "written" });
    await test.controller.approve("keep-edits");
    expect(test.call).toHaveBeenCalledExactlyOnceWith({
      action: "approve-change",
      planId: PLAN,
      changeId: CHANGE,
      expectedVersion: 3,
      choice: "keep-edits",
      shown: [{ planWorkoutId: KEPT, basis: BASIS }],
    });
    expect(test.published[0]).toMatchObject({ busy: true, notice: null, error: null });
    expect(test.state()).toMatchObject({
      busy: false,
      notice: "Change applied. intervals.icu has it now.",
      focusRequest: { target: "change", revision: 1 },
    });
    expect(test.libraryChanged).toHaveBeenCalledOnce();
    expect(test.calendarChanged).toHaveBeenCalledOnce();
  });

  it("says the approved change is not on intervals.icu yet while its write is still pending", async () => {
    const test = harness({ status: "change-approved", intervals: "waiting" });
    await test.controller.approve("keep-edits");
    expect(test.state()).toMatchObject({
      busy: false,
      notice: "Change applied to your Plan. It is not on intervals.icu yet.",
      focusRequest: { target: "change", revision: 1 },
    });
  });

  it("refreshes the card and says so when the Change was updated since it was shown", async () => {
    const test = harness({ status: "change-updated" });
    await test.controller.approve("replace-edits");
    expect(test.state()).toMatchObject({
      busy: false,
      notice: "This Change was updated. Look at it again before you approve it.",
    });
    expect(test.libraryChanged).toHaveBeenCalledOnce();
    expect(test.calendarChanged).not.toHaveBeenCalled();
  });

  it("keeps training unchanged and refreshes when the approve is refused or unconfirmed", async () => {
    const refused = harness({ status: "refused", reason: "plan-change-refused" });
    await refused.controller.approve("replace-edits");
    expect(refused.state()).toMatchObject({
      busy: false,
      notice: "This Change could not be applied. Training and the pending preview are unchanged.",
    });
    expect(refused.libraryChanged).toHaveBeenCalledOnce();
    const lost = harness(new Error("connection closed"));
    await lost.controller.approve("replace-edits");
    expect(lost.state()).toMatchObject({
      busy: false,
      notice:
        "The Change result could not be confirmed. The Plan library will show the current state after refresh.",
    });
    expect(lost.libraryChanged).toHaveBeenCalledOnce();
  });

  it("ends Chat's Plan Change routing once the approve applies, as Chat's Apply does", async () => {
    const routing = { ...EMPTY_PLAN_CHANGE_SURFACE, open: true, textRouting: true, planId: PLAN };
    const test = harness({ status: "change-approved", intervals: "written" }, routing);
    await test.controller.approve("keep-edits");
    expect(test.state()).toMatchObject({ open: true, planId: PLAN, textRouting: false });
  });

  it("keeps Chat's Plan Change routing while the card stays to be approved again", async () => {
    const routing = { ...EMPTY_PLAN_CHANGE_SURFACE, open: true, textRouting: true, planId: PLAN };
    const replies: (PlanCalendarRpcResult | Error)[] = [
      { status: "change-updated" },
      { status: "refused", reason: "plan-change-refused" },
      new Error("connection closed"),
    ];
    for (const reply of replies) {
      const test = harness(reply, routing);
      await test.controller.approve("replace-edits");
      expect(test.state()).toMatchObject({ busy: false, textRouting: true });
    }
  });

  it("does nothing while another Plan Change action is busy", async () => {
    const test = harness(
      { status: "change-approved", intervals: "written" },
      { ...EMPTY_PLAN_CHANGE_SURFACE, busy: true },
    );
    await test.controller.approve("replace-edits");
    expect(test.call).not.toHaveBeenCalled();
    expect(test.published).toEqual([]);
  });
});
