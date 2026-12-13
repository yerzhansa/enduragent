import type {
  ChatPlan,
  ChatState,
  DecidedPlanChange,
  PlanChangeModel,
  PlanChangeWorkout,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PlanChangeCard } from "../src/ui/coach-chat/plan-change/PlanChangeCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const PLAN_ID = "01J00000000000000000000PLN";
const CHANGE_ID = "01J00000000000000000000CHG";

function workout(
  id: string,
  date: string,
  minutes: number,
  name = "Endurance ride",
): PlanChangeWorkout {
  return { id, name, kind: "endurance", date, minutes, pinned: false, guidance: "", power: null };
}

const weeks = (minutes: readonly number[]) =>
  minutes.map((value, index) => ({ number: index + 1, minutes: value }));

const FULL: PlanChangeModel = {
  changeId: CHANGE_ID,
  planId: PLAN_ID,
  baseRevisionNumber: 1,
  status: "pending",
  title: "Limit weekday duration",
  intent: { kind: "weekday-duration", day: 3, minutes: 30 },
  diff: [
    {
      workoutId: "w1",
      before: workout("w1", "2031-05-14", 100),
      after: workout("w1", "2031-05-14", 30),
    },
    {
      workoutId: "w2",
      before: workout("w2", "2031-05-21", 110),
      after: workout("w2", "2031-05-21", 30),
    },
  ],
  totals: {
    before: { plan: 600, weeks: weeks([200, 200, 200]) },
    after: { plan: 450, weeks: weeks([200, 130, 120]) },
  },
  supersedes: null,
  supersededBy: null,
  resultRevisionNumber: null,
  undo: null,
  confidence: "Moderate confidence",
  premises: [
    { id: "confirmed-limits", label: "Confirmed limits", source: "You", value: "" },
    {
      id: "request",
      label: "Request",
      source: "You",
      value: { kind: "text", text: "Wednesdays at most 30 minutes" },
    },
    {
      id: "change",
      label: "Change",
      source: "Coach",
      value: { kind: "weekday-duration", day: 3, minutes: 30 },
    },
  ],
} as PlanChangeModel;

const ONE: PlanChangeModel = {
  ...FULL,
  title: "Shorter Friday",
  diff: [
    {
      workoutId: "w3",
      before: workout("w3", "2031-05-16", 45, "Easy ride"),
      after: workout("w3", "2031-05-16", 30, "Easy ride"),
    },
  ],
};

const KEPT: PlanChangeModel = {
  ...FULL,
  title: "Limit weekly hours",
  diff: [
    FULL.diff[0]!,
    {
      workoutId: "w4",
      before: workout("w4", "2031-05-17", 75, "Long ride"),
      after: workout("w4", "2031-05-17", 90, "Long ride"),
      keptEdit: {
        planWorkoutId: "w4",
        edit: "shortened",
        editedAt: null,
        updated: false,
        basis: "x",
      },
    } as PlanChangeModel["diff"][number],
  ],
};

function planWith(values: Partial<ChatPlan>): ChatPlan {
  return {
    calendarConnected: false,
    changesPaused: null,
    creation: null,
    active: {
      planId: PLAN_ID,
      version: 3,
      name: "General fitness",
      start: "2031-05-05",
      end: "2031-06-01",
      weeks: 4,
      status: "active",
      todayChoice: null,
    },
    pending: [],
    decided: [],
    ...values,
  } as unknown as ChatPlan;
}

const decided = (values: Partial<DecidedPlanChange>): DecidedPlanChange =>
  ({
    changeId: CHANGE_ID,
    status: "applied",
    title: FULL.title,
    intent: FULL.intent,
    resultRevisionNumber: 2,
    undo: { eligible: true },
    changedWorkouts: 2,
    shortDiff: FULL.diff.map(({ before, after }) => ({ before, after })),
    eventSource: null,
    ...values,
  }) as DecidedPlanChange;

const card = () => screen.getByRole("region");
const actionLabels = () =>
  within(card())
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("Plan Change cards in the new Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const show = async (plan: ChatPlan, changeId: string | null = CHANGE_ID) => {
    await act(() => chat.show(chatState({ plan } as Partial<ChatState>)));
    return renderLocalized(<PlanChangeCard changeId={changeId} />);
  };

  it("the full card shows the change, the totals and the facts, with the main action first", async () => {
    await show(planWith({ pending: [FULL] }));
    expect(card().getAttribute("data-coach-card")).toBe("plan-change");
    expect(card().textContent).toContain("Plan Change · needs your OK");
    expect(card().textContent).toContain(
      "Your training stays the same until you apply these changes.",
    );
    expect(card().textContent).toContain("Plan totals600 min → 450 min");
    expect(card().textContent).toContain("Main GoalGeneral fitness");
    expect(actionLabels()).toEqual(["Apply to Plan", "Cancel", "View evidence"]);
    expect(within(card()).getByRole("button", { name: "Apply to Plan" }).dataset["emphasis"]).toBe(
      "primary",
    );
  });

  it("the races before and after show with the role each one has", async () => {
    const meadow = { name: "Meadow ride", date: "2031-05-17" };
    await show(
      planWith({
        pending: [
          {
            ...FULL,
            supportingEvents: {
              before: [{ ...meadow, role: "Training" }],
              after: [
                { ...meadow, role: "Important" },
                { name: "Hill loop", date: "2031-05-24", role: "Training" },
              ],
            },
          },
        ],
      }),
    );
    expect(card().textContent).toContain("Other races beforeMeadow ride · 17 May 2031 · Training");
    expect(card().textContent).toContain(
      "Other races afterMeadow ride · 17 May 2031 · Important; Hill loop · 24 May 2031 · Training",
    );
  });

  it("no race list from the coach leaves the race rows out", async () => {
    await show(planWith({ pending: [FULL] }));
    expect(card().textContent).not.toContain("Other races");
  });

  it("an empty race list says None", async () => {
    await show(planWith({ pending: [{ ...FULL, supportingEvents: { before: [], after: [] } }] }));
    expect(card().textContent).toContain("Other races beforeNone");
    expect(card().textContent).toContain("Other races afterNone");
  });

  it("weeks that do not change fold into one line", async () => {
    await show(planWith({ pending: [FULL] }));
    expect(card().textContent).not.toContain("Week 1200");
    expect(card().textContent).toContain("Week 2200 min → 130 min");
    expect(card().textContent).toContain("Week 1 stays the same.");
  });

  it("View evidence opens the source details inside the card", async () => {
    await show(planWith({ pending: [FULL] }));
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const sources = within(card()).getByRole("table", { name: "Source details" });
    expect(sources.textContent).toContain("Confirmed limits · YouNone");
    expect(sources.textContent).toContain("Request · YouWednesdays at most 30 minutes");
    expect(sources.textContent).toContain("Change · CoachWed · 30 min");
  });

  it("Apply sends the change once per click and keeps the same command after a lost answer", async () => {
    let lose = true;
    chat.coach.answer = (method) => {
      if (method !== "plan_change.apply") return {};
      if (lose) {
        lose = false;
        throw new Error("lost");
      }
      return {
        status: "applied",
        changeId: CHANGE_ID,
        revisionNumber: 2,
        version: 4,
        intervals: { status: "not-connected" },
      };
    };
    await show(planWith({ pending: [FULL] }));
    const apply = within(card()).getByRole("button", { name: "Apply to Plan" });
    await userEvent.click(apply);
    expect(within(card()).getByRole("alert").textContent).toBe(
      "Couldn’t apply this change, so your Plan stays the same.",
    );
    await userEvent.click(apply);
    const sent = chat.coach.calls.filter(({ method }) => method === "plan_change.apply");
    expect(sent).toHaveLength(2);
    const [first, second] = sent.map(({ params }) => params as Record<string, unknown>);
    expect(first).toMatchObject({
      planId: PLAN_ID,
      changeId: CHANGE_ID,
      expectedVersion: 3,
      decision: "apply",
    });
    expect(second?.["commandId"]).toBe(first?.["commandId"]);
  });

  it("a paused Plan Change says why on the card and turns Apply off, then says when it can apply", async () => {
    const { rerender } = await show(
      planWith({
        pending: [FULL],
        changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 },
      }),
    );
    expect(within(card()).getByRole("button", { name: "Apply to Plan" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(card().textContent).toContain(
      "Not applied: your synced training is more than 24 hours old.",
    );
    expect(card().textContent).toContain("Sync your training data, then apply this change here.");
    await act(() => chat.show(chatState({ plan: planWith({ pending: [FULL] }) })));
    rerender(<PlanChangeCard changeId={CHANGE_ID} />);
    expect(within(card()).getByRole("button", { name: "Apply to Plan" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(card().textContent).toContain(
      "Your training data is up to date, so you can apply this now.",
    );
  });

  it("a kept intervals.icu edit is marked, and each button says its step", async () => {
    await show(planWith({ pending: [KEPT] }));
    expect(card().textContent).toContain("Replaces your intervals.icu edit");
    expect(actionLabels()).toEqual([
      "Approve 2 changes",
      "Approve, keep my Sat 17",
      "Cancel",
      "View evidence",
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Approve, keep my Sat 17" }));
    expect(chat.coach.calls.at(-1)).toMatchObject({
      method: "plan.calendar",
      params: {
        action: "approve-change",
        choice: "keep-edits",
        changeId: CHANGE_ID,
        shown: [{ planWorkoutId: "w4", basis: "x" }],
      },
    });
  });

  it("a change to one workout is the short card, and Not now cancels it and answers the card", async () => {
    chat.coach.answer = (method) =>
      method === "plan_change.apply"
        ? { status: "cancelled", changeId: CHANGE_ID, version: 4 }
        : {};
    await show(planWith({ pending: [ONE] }));
    expect(card().textContent).toContain("Workout change · needs your OK");
    expect(card().textContent).toContain("Friday: Easy ride becomes 30 min");
    expect(actionLabels()).toEqual(["Approve", "Not now"]);
    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(chat.coach.calls.map(({ method }) => method)).toEqual([
      "plan_change.apply",
      "answerCoachCard",
    ]);
    expect(chat.coach.calls[1]?.params).toEqual({ answer: "not-now", changeId: CHANGE_ID });
  });

  it("the choice for today offers each eligible workout and says why the others cannot go", async () => {
    const plan = planWith({});
    const active = {
      ...plan.active!,
      todayChoice: {
        date: "2031-05-14",
        dayStartMs: 0,
        eligible: [{ workoutId: "w1", name: "Controlled effort", minutes: 90, kind: "hard" }],
        blocked: [
          { workoutId: "w2", name: "Long ride", reason: "Too long for today’s limit of 120 min." },
        ],
        reason: null,
      },
    };
    await show({ ...plan, active } as ChatPlan, null);
    expect(card().textContent).toContain("Today · needs your choice");
    expect(card().textContent).toContain("Long rideToo long for today’s limit of 120 min.");
    await userEvent.click(screen.getByRole("button", { name: "Review Controlled effort" }));
    expect(chat.coach.calls.at(-1)).toMatchObject({
      method: "plan_change.preview",
      params: {
        planId: PLAN_ID,
        expectedVersion: 3,
        intent: { kind: "choose-workout", workoutId: "w1" },
      },
    });
  });

  it("a decided Plan Change is one line with See what changed and Undo", async () => {
    chat.coach.answer = (method) =>
      method === "plan_change.read"
        ? { status: "found", change: { ...FULL, status: "applied", undo: { eligible: true } } }
        : {};
    const { container } = await show(planWith({ decided: [decided({})] }));
    expect(screen.queryByRole("region")).toBeNull();
    expect(container.querySelector("[data-coach-card-line]")?.textContent).toContain(
      "Applied · Limit weekday duration",
    );
    await userEvent.click(screen.getByRole("button", { name: "See what changed" }));
    expect(chat.coach.calls).toContainEqual({
      method: "plan_change.read",
      params: { changeId: CHANGE_ID },
    });
    expect(container.textContent).toContain("Plan totals600 min → 450 min");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(chat.coach.calls.at(-1)).toMatchObject({
      method: "plan_change.preview",
      params: { intent: { kind: "inverse", changeId: CHANGE_ID } },
    });
  });

  it("each way a change can close has its own line", async () => {
    for (const [values, line] of [
      [{ status: "cancelled", undo: null }, "Not applied · Limit weekday duration"],
      [{ status: "superseded", undo: null }, "Replaced by a newer change · Limit weekday duration"],
      [{ status: "stale", undo: null }, "Not applied · your Plan changed first"],
    ] as const) {
      const { container, unmount } = await show(planWith({ decided: [decided(values)] }));
      expect(container.textContent).toBe(line);
      unmount();
    }
    const one = decided({
      shortDiff: ONE.diff.map(({ before, after }) => ({ before, after })),
      changedWorkouts: 1,
    });
    const { container } = await show(planWith({ decided: [one] }));
    expect(container.textContent).toBe("Approved · Friday’s Easy ride is 30 minUndo");
  });

  it("a Life happened change shows its receipt", async () => {
    const lifeHappened = decided({
      intent: { kind: "life-happened", date: "2031-05-14", result: { kind: "rest" } } as never,
      receipt: { kind: "life-happened", date: "2031-05-14", result: { kind: "rest" } },
    });
    const { container } = await show(planWith({ decided: [lifeHappened] }));
    expect(container.textContent).toBe("Life happened · Wed 14 May is now a rest day");
  });
});
