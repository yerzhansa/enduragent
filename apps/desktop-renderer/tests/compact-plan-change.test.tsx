import type {
  ListPlansResult,
  PlanChangeModel,
  PlanChangeWorkout,
  PlanningReadModel,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compactWorkoutChange, inThisTrainingWeekOrNext } from "../src/chat/compact-change";
import { EMPTY_CHAT_SURFACE, type ChatActions } from "../src/state/chat-slice";
import type { CoachCardActions } from "../src/state/coach-card-slice";
import { useEnduragentStore } from "../src/state/store";
import { PlanChangeCard } from "../src/ui/chat/PlanChangeCards";
import { renderLocalized } from "./language-harness";

const active: NonNullable<ListPlansResult["active"]> = {
  supportingEventCandidates: [],
  planId: "active-change",
  version: 7,
  name: "Build steady power",
  start: "1998-12-07",
  end: "1999-01-03",
  weeks: 4,
  status: "active",
  closeReason: null,
  closedAt: null,
  activatedAt: "1998-12-07",
  todayChoice: null,
  calendar: { status: "pending", window: null, currentThrough: null, error: null },
  creationId: null,
};

const longRide: PlanChangeWorkout = {
  id: "workout-long",
  name: "Long ride",
  kind: "long",
  date: "1998-12-12",
  minutes: 100,
  pinned: false,
  guidance: "Ride steady",
  power: null,
};

function change(patch: Partial<PlanChangeModel> = {}): PlanChangeModel {
  return {
    changeId: "01H00000000000000000000000",
    planId: active.planId,
    baseRevisionNumber: 1,
    status: "pending",
    title: "Lengthen Saturday’s long ride",
    intent: { kind: "longest-workout", minutes: 120 },
    diff: [{ workoutId: longRide.id, before: longRide, after: { ...longRide, minutes: 120 } }],
    totals: {
      before: { plan: 600, weeks: [{ number: 1, minutes: 300 }] },
      after: { plan: 620, weeks: [{ number: 1, minutes: 320 }] },
    },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: null,
    undo: null,
    confidence: "Confirmed",
    premises: [],
    ...patch,
  };
}

const planning: PlanningReadModel = {
  schemaVersion: 1,
  status: "ready",
  asOfDateKey: 19981210,
  plan: {
    planId: active.planId,
    name: active.name,
    lifecycle: "active",
    startDateKey: 19981207,
    totalWeeks: 4,
  },
} as unknown as PlanningReadModel;

function library(
  changes: readonly PlanChangeModel[],
  patch: Partial<ListPlansResult> = {},
): ListPlansResult {
  return {
    calendarConnected: true,
    legacy: null,
    active,
    creation: null,
    closed: [],
    pendingChangeCheck: null,
    changesPaused: null,
    changes: [...changes],
    ...patch,
  };
}

let applyPlanChange = vi.fn();
let previewPlanChange = vi.fn();
let notNow = vi.fn(async () => true);

function show(model: PlanChangeModel, patch: Partial<ListPlansResult> = {}) {
  act(() =>
    useEnduragentStore.setState({
      planLibrary: { status: "ready", value: library([model], patch) },
    }),
  );
  return renderLocalized(<PlanChangeCard change={model} />, "en-GB");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(1998, 11, 10, 9, 0));
  applyPlanChange = vi.fn();
  previewPlanChange = vi.fn();
  notNow = vi.fn(async () => true);
  const cardActions: CoachCardActions = {
    answer: vi.fn(async () => true),
    notNow,
    openRide: vi.fn(),
    askCoach: vi.fn(),
    openCalendarWeek: vi.fn(),
    signInAgain: vi.fn(),
    syncNow: vi.fn(),
  };
  useEnduragentStore.setState({
    activeView: "chat",
    chat: EMPTY_CHAT_SURFACE,
    chatActions: { applyPlanChange, previewPlanChange } as unknown as ChatActions,
    coachCardActions: cardActions,
    planSurface: { status: "ready", value: planning },
    planChange: {
      open: true,
      textRouting: false,
      planId: active.planId,
      busy: false,
      error: null,
      notice: null,
      focusRequest: null,
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("compact workout change", () => {
  it("shows a one-workout change compactly and runs Approve and Not now", async () => {
    const user = userEvent.setup();
    show(change());

    const card = screen.getByRole("region", { name: "Saturday: Long ride becomes 2 h 0 min" });
    expect(within(card).getByText("Workout change · needs your OK")).toBeInTheDocument();
    expect(within(card).getByText("Sat 12 Dec · Long ride")).toBeInTheDocument();
    expect(within(card).getByText("1 h 40 min → 2 h 0 min")).toBeInTheDocument();
    expect(
      within(card).getByText("Goes to intervals.icu after you approve, so your head unit gets it."),
    ).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Apply to Plan" })).not.toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Approve" }));
    expect(applyPlanChange).toHaveBeenCalledWith("apply");

    await user.click(within(card).getByRole("button", { name: "Not now" }));
    expect(notNow).toHaveBeenCalledWith("01H00000000000000000000000");
  });

  it("keeps the full Plan Change card for a two-workout change", () => {
    const second = { ...longRide, id: "workout-second", date: "1998-12-19" };
    show(
      change({
        diff: [
          { workoutId: longRide.id, before: longRide, after: { ...longRide, minutes: 120 } },
          { workoutId: second.id, before: second, after: { ...second, minutes: 120 } },
        ],
      }),
    );

    expect(
      screen.getByRole("region", { name: "Lengthen Saturday’s long ride" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply to Plan" })).toBeInTheDocument();
    expect(screen.queryByText("Workout change · needs your OK")).not.toBeInTheDocument();
  });

  it("collapses an approved change to its receipt and keeps Undo while it can be undone", async () => {
    const user = userEvent.setup();
    show(change({ status: "applied", undo: { eligible: true }, resultRevisionNumber: 2 }));

    expect(
      screen.getByText("Approved · Saturday’s Long ride is 2 h 0 min on intervals.icu"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(previewPlanChange).toHaveBeenCalledWith({
      kind: "inverse",
      changeId: "01H00000000000000000000000",
    });
  });

  it("collapses a change the athlete said Not now to to Not applied", () => {
    show(change({ status: "cancelled" }));

    expect(
      screen.getByText("Not applied · Saturday’s Long ride stays 1 h 40 min"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("leaves out the intervals.icu sentence for a workout beyond next Training Week", () => {
    const later = { ...longRide, date: "1998-12-26" };
    show(
      change({ diff: [{ workoutId: later.id, before: later, after: { ...later, minutes: 120 } }] }),
    );

    expect(
      screen.getByRole("region", { name: "Saturday: Long ride becomes 2 h 0 min" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Goes to intervals\.icu/u)).not.toBeInTheDocument();
  });

  it("says nothing about intervals.icu when the calendar is not connected", () => {
    const first = show(change(), { calendarConnected: false });
    expect(screen.queryByText(/intervals\.icu/u)).not.toBeInTheDocument();
    first.unmount();

    show(
      change({
        status: "applied",
        undo: { eligible: false, reason: "not-newest" },
        resultRevisionNumber: 2,
      }),
      {
        calendarConnected: false,
      },
    );
    expect(screen.getByText("Approved · Saturday’s Long ride is 2 h 0 min")).toBeInTheDocument();
  });

  it("points paused Approve and Undo at the paused notice", () => {
    const paused = { changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 } } as const;
    const first = show(change(), paused);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("group")).toHaveAttribute("aria-describedby", "plan-changes-notice");
    first.unmount();

    show(change({ status: "applied", undo: { eligible: true }, resultRevisionNumber: 2 }), paused);
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Undo" })).toHaveAttribute(
      "aria-describedby",
      "plan-changes-notice",
    );
  });
});

describe("compact workout change rules", () => {
  it("keeps moves, kept edits, added or removed workouts and FTP changes on the full card", () => {
    expect(compactWorkoutChange(change())).toEqual({
      name: "Long ride",
      dateKey: 19981212,
      beforeMinutes: 100,
      afterMinutes: 120,
    });
    const moved = { ...longRide, date: "1998-12-13" };
    for (const full of [
      change({ diff: [{ workoutId: longRide.id, before: longRide, after: moved }] }),
      change({ diff: [{ workoutId: longRide.id, before: null, after: longRide }] }),
      change({ diff: [{ workoutId: longRide.id, before: longRide, after: null }] }),
      change({
        diff: [
          {
            workoutId: longRide.id,
            before: longRide,
            after: { ...longRide, kind: "easy", name: "Easy ride" },
          },
        ],
      }),
      change({ intent: { kind: "ftp", watts: 250 } }),
      change({ intent: { kind: "inverse", changeId: "01H00000000000000000000001" } }),
      change({
        diff: [
          {
            workoutId: longRide.id,
            before: longRide,
            after: { ...longRide, minutes: 120 },
            keptEdit: {
              planWorkoutId: longRide.id,
              basis: "0".repeat(64),
              edit: "shortened",
              editedAt: null,
              updated: false,
            },
          },
        ],
      }),
    ]) {
      expect(compactWorkoutChange(full)).toBeNull();
    }
  });

  it("counts Training Weeks from the Plan start, with Week 1 before the Plan starts", () => {
    const plan = { name: "Synthetic Plan", startDateKey: 19981207, totalWeeks: 4 };
    expect(inThisTrainingWeekOrNext(plan, 19981210, 19981213)).toBe(true);
    expect(inThisTrainingWeekOrNext(plan, 19981210, 19981220)).toBe(true);
    expect(inThisTrainingWeekOrNext(plan, 19981210, 19981221)).toBe(false);
    expect(inThisTrainingWeekOrNext(plan, 19981201, 19981214)).toBe(true);
    expect(inThisTrainingWeekOrNext(plan, 19981201, 19981221)).toBe(false);
    expect(inThisTrainingWeekOrNext(plan, 19990110, 19981230)).toBe(false);
    expect(inThisTrainingWeekOrNext(null, 19981210, 19981212)).toBe(false);
  });
});
