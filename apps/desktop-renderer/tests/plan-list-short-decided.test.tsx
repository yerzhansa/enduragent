import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { ListPlansResult, PlanChangeModel } from "@enduragent/coach-contract";
import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoachChangeController } from "../src/calendar/coach-change-controller";
import { CALENDAR_START } from "../src/calendar/controller";
import { LIFE_HAPPENED_START } from "../src/calendar/life-happened-controller";
import type { DesktopCoachClient } from "../src/coach-client";
import { EMPTY_PLAN_CHANGE_SURFACE, planChangePendingInLibrary } from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { tapUsageEvents } from "../src/usage-events/rpc-tap";
import { calendarRead, plan, PLAN_ID, week, workout, workoutId } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const TODAY = 19980107;
const WAITING = "0".repeat(25) + "C";
const EASY = "0".repeat(25) + "E";
const SRC = resolve(import.meta.dirname, "../src");

const ride = {
  id: "draft-wed",
  name: "Controlled effort",
  kind: "hard",
  date: "1998-01-07",
  minutes: 90,
  pinned: false,
  guidance: "Ride hard",
  power: null,
} as const;

const KEPT_EDIT = {
  planWorkoutId: workoutId(1),
  basis: "b".repeat(64),
  edit: "shortened",
  editedAt: null,
  updated: false,
} as const;

function change(
  changeId: string,
  status: PlanChangeModel["status"],
  intent: PlanChangeModel["intent"],
): PlanChangeModel {
  const waits = status === "pending" ? { keptEdit: KEPT_EDIT } : {};
  return {
    changeId,
    planId: PLAN_ID,
    baseRevisionNumber: 2,
    status,
    title: `Change ${changeId.at(-1)}`,
    intent,
    diff: [{ workoutId: ride.id, before: ride, after: { ...ride, minutes: 45 }, ...waits }],
    totals: { before: { plan: 90, weeks: [] }, after: { plan: 45, weeks: [] } },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: status === "applied" ? 3 : null,
    undo: status === "applied" ? { eligible: false, reason: "not-newest" } : null,
    confidence: "High",
    premises: [],
  };
}

const INTENTS = {
  tap: {
    kind: "life-happened",
    date: "1998-01-07",
    workoutId: ride.id,
    rule: { kind: "date-duration", minutes: 45 },
  },
  "keep it easy": { kind: "no-hard-training", start: "1998-01-08", end: "1998-01-14" },
  "feel better": { kind: "end-no-hard-training", changeId: EASY, end: "1998-01-07" },
  coach: { kind: "longest-workout", minutes: 45 },
} as const satisfies Record<string, PlanChangeModel["intent"]>;

const decided = Object.values(INTENTS).flatMap((intent, row) =>
  (["applied", "cancelled", "superseded", "stale"] as const).map((status, column) =>
    change(`${"0".repeat(24)}${row}${column}`, status, intent),
  ),
);

function libraries(waiting: PlanChangeModel | null) {
  const full: ListPlansResult = {
    calendarConnected: true,
    legacy: null,
    active: {
      supportingEventCandidates: [],
      planId: PLAN_ID,
      version: 4,
      name: "Build steady power",
      start: "1998-01-05",
      end: "1998-02-01",
      weeks: 4,
      status: "active",
      closeReason: null,
      closedAt: null,
      activatedAt: "1998-01-05",
      todayChoice: null,
      calendar: { status: "pending", window: null, currentThrough: null, error: null },
      creationId: null,
    },
    creation: null,
    closed: [],
    pendingChangeCheck: null,
    changesPaused: null,
    changes: waiting === null ? decided : [...decided, waiting],
  };
  const light = { ...full, changes: waiting === null ? [] : [waiting], decided: [] };
  return { full, light };
}

const CASES = [
  ["no waiting change", null],
  ...Object.entries(INTENTS).map(
    ([name, intent]) => [`${name} waiting`, change(WAITING, "pending", intent)] as const,
  ),
] as const;

function calendarHtml(library: ListPlansResult, open: "today" | "banner"): string {
  const read = calendarRead(
    TODAY,
    plan(19980105, [week(1, 19980105)], [workout(1, TODAY)], {
      version: 4,
      lifeHappened: {
        dateKey: TODAY,
        workoutId: ride.id,
        planWorkoutId: workoutId(1),
        original: { name: ride.name, durationS: 5_400, kind: "hard" },
        options: ["only-45-min", "cant-ride", "tired-or-sick"],
        applied: null,
        confirm: true,
        pendingChangeId: WAITING,
      },
      keepingEasy: {
        startDateKey: 19980108,
        endDateKey: 19980114,
        changeId: EASY,
        pendingChangeId: WAITING,
      },
    }),
  );
  act(() => {
    useEnduragentStore.getState().setPlanLibrary({ status: "ready", value: library });
    useEnduragentStore.setState({
      calendar: { kind: "ready", read, range: { firstRowStart: 19980105, rowCount: 1 } },
      lifeHappened: { ...LIFE_HAPPENED_START, open },
    } as Partial<ReturnType<typeof useEnduragentStore.getState>>);
  });
  const { container } = render(<CalendarView />);
  const popovers = [...document.querySelectorAll("[data-parity$='popover']")];
  const html = [container, ...popovers].map((part) => part.innerHTML).join("\n");
  cleanup();
  return html.replace(/_r_[0-9a-z]+_/gu, "id");
}

async function usageEvents(library: ListPlansResult, waiting: PlanChangeModel | null) {
  const record = vi.fn();
  const answers: Readonly<Record<string, unknown>> = {
    "plan.list": library,
    "plan_change.apply": { status: "applied" },
  };
  const client = {
    call: async (method: string, request: { readonly changeId?: string }) => ({
      ...(answers[method] as object),
      ...(method === "plan_change.apply" ? { changeId: request.changeId } : {}),
    }),
  } as unknown as DesktopCoachClient;
  const tapped = await tapUsageEvents(
    { getClient: async () => client } as never,
    {
      record,
    } as never,
  ).getClient();
  await tapped.call("plan.list", {});
  await tapped.call("plan_change.apply", { changeId: waiting?.changeId ?? "none" } as never);
  await new Promise((done) => setTimeout(done, 0));
  return record.mock.calls;
}

async function approval(library: ListPlansResult) {
  const call = vi.fn(async () => ({ status: "change-updated" }) as const);
  await createCoachChangeController({
    call,
    readLibrary: () => library,
    readSurface: () => EMPTY_PLAN_CHANGE_SURFACE,
    publish: () => undefined,
    libraryChanged: async () => undefined,
    calendarChanged: () => undefined,
  }).approve("keep-edits");
  return call.mock.calls;
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      lifeHappened: LIFE_HAPPENED_START,
      planLibrary: { status: "loading", value: null },
      planChange: EMPTY_PLAN_CHANGE_SURFACE,
    });
  });
});

describe("the readers of plan.list outside the old Chat, when a decided Plan Change is short", () => {
  it.each(CASES)("Calendar shows the same page with %s", (_name, waiting) => {
    const { full, light } = libraries(waiting);
    for (const open of ["today", "banner"] as const) {
      const page = calendarHtml(full, open);
      expect(calendarHtml(light, open)).toBe(page);
    }
  });

  it("Calendar shows the waiting change of plan.list, so the comparison sees it", () => {
    const pages = (intent: PlanChangeModel["intent"], open: "today" | "banner") =>
      [change(WAITING, "pending", intent), null].map((waiting) =>
        calendarHtml(libraries(waiting).light, open),
      );
    for (const [intent, open] of [
      [INTENTS.tap, "today"],
      [INTENTS["keep it easy"], "today"],
      [INTENTS["feel better"], "banner"],
    ] as const) {
      const [waiting, none] = pages(intent, open);
      expect(waiting).not.toBe(none);
    }
  });

  it.each(CASES)("the rest of the window does the same with %s", async (_name, waiting) => {
    const { full, light } = libraries(waiting);
    expect(planChangePendingInLibrary(light)).toBe(planChangePendingInLibrary(full));
    expect(await approval(light)).toEqual(await approval(full));
    expect(await usageEvents(light, waiting)).toEqual(await usageEvents(full, waiting));
    const noticeOf = (library: ListPlansResult) => {
      const changesPaused = { reason: "sync-stale" } as unknown as ListPlansResult["changesPaused"];
      useEnduragentStore.setState({ planChange: EMPTY_PLAN_CHANGE_SURFACE });
      useEnduragentStore
        .getState()
        .setPlanLibrary({ status: "ready", value: { ...library, changesPaused } });
      return useEnduragentStore.getState().planChange;
    };
    expect(noticeOf(light)).toEqual(noticeOf(full));
  });

  it("no other file reads the Plan Changes of plan.list", () => {
    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/u.test(file) && !/^(?:ui\/)?chat\//u.test(file))
      .filter((file) =>
        /\b(?:library|value|result)\??\.changes\b/u.test(readFileSync(join(SRC, file), "utf8")),
      )
      .map((file) => relative(SRC, join(SRC, file)));
    expect(files.sort()).toEqual([
      "calendar/coach-change-controller.ts",
      "calendar/life-happened.ts",
      "plan/plan-change-view.ts",
      "plan/supporting-events.ts",
      "state/plan-slice.ts",
      "usage-events/rpc-tap.ts",
    ]);
  });
});
