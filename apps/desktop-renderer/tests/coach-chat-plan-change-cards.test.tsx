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
import { recordCoachUsage } from "./coach-usage-recording";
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
  confidence:
    "Moderate confidence. Based on your confirmed limits and the available training record.",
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

const card = () => screen.getAllByRole("region")[0]!;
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
    expect(card().textContent).toContain(
      "ConfidenceModerate confidence. Based on your confirmed limits and the available training record.Apply",
    );
    expect(actionLabels()).toEqual(["Apply to Plan", "Cancel", "View evidence"]);
    expect(within(card()).getByRole("button", { name: "Apply to Plan" }).dataset["emphasis"]).toBe(
      "primary",
    );
  });

  it("reports an undone change once the undo is applied, and a refused one as an error", async () => {
    const usage = recordCoachUsage();
    const undo = { ...FULL, intent: { kind: "inverse", changeId: PLAN_ID } } as PlanChangeModel;
    await show(planWith({ pending: [undo] }));
    chat.coach.answer = () => ({ status: "rejected", reason: "not-eligible" });
    await userEvent.click(screen.getByRole("button", { name: "Apply to Plan" }));
    expect(usage.events).toEqual([
      { name: "error_shown", properties: { where: "plan-change.failed" } },
    ]);
    usage.events.length = 0;
    chat.coach.answer = () => ({ status: "cancelled", changeId: CHANGE_ID });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(usage.events).toEqual([]);
    chat.coach.answer = () => ({ status: "applied", changeId: CHANGE_ID, intervals: null });
    await userEvent.click(screen.getByRole("button", { name: "Apply to Plan" }));
    expect(usage.events).toEqual([{ name: "plan_change_undone" }]);
    usage.stop([PLAN_ID, CHANGE_ID, "2031"]);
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
    const evidence = screen.getByRole("button", { name: "View evidence" });
    await userEvent.click(evidence);
    const sources = screen.getByRole("region", { name: "Source details" });
    expect(evidence.getAttribute("aria-expanded")).toBe("true");
    expect(sources.textContent).toContain("Confirmed limits · YouNone");
    expect(sources.textContent).toContain("Request · YouWednesdays at most 30 minutes");
    expect(sources.textContent).toContain("Change · CoachWed · 30 min");
    await userEvent.click(evidence);
    expect(screen.queryByRole("region", { name: "Source details" })).toBeNull();
    expect(document.activeElement).toBe(evidence);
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
        intervals: "not-connected",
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

  it("each button the pause turns off says why as its description", async () => {
    const paused = { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 } as const;
    const reason =
      "Not applied: your synced training is more than 24 hours old. Sync your training data, then apply this change here.";
    for (const [change, buttons] of [
      [FULL, ["Apply to Plan"]],
      [KEPT, ["Approve 2 changes", "Approve, keep my Sat 17"]],
      [ONE, ["Approve"]],
    ] as const) {
      const { unmount } = await show(planWith({ pending: [change], changesPaused: paused }));
      for (const name of buttons) {
        expect(within(card()).getByRole("button", { name })).toHaveAccessibleDescription(reason);
      }
      expect(
        within(card()).getByRole("button", { name: /^(Cancel|Not now)$/u }),
      ).not.toHaveAccessibleDescription();
      unmount();
    }
    const { unmount } = await show(planWith({ decided: [decided({})], changesPaused: paused }));
    expect(screen.getByRole("button", { name: "Undo" })).toHaveAccessibleDescription(reason);
    expect(screen.getByText(/24 hours old/u)).not.toBeVisible();
    unmount();
    const other = { ...FULL, changeId: "01J00000000000000000000NXT" };
    await show(planWith({ decided: [decided({})], pending: [other] }));
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toBeDisabled();
    expect(undo).not.toHaveAccessibleDescription();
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
    expect(container.querySelector("[data-tone]")?.getAttribute("data-tone")).toBe("success");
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

describe("Plan Change results in the new Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const showPlan = (plan: ChatPlan) =>
    act(() => chat.show(chatState({ plan } as Partial<ChatState>)));

  const applyWith = async (change: PlanChangeModel, answer: Record<string, unknown>) => {
    chat.coach.answer = (method) => (method === "plan_change.apply" ? answer : {});
    await showPlan(planWith({ pending: [change] }));
    const view = renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    await userEvent.click(screen.getByRole("button", { name: /^(Apply to Plan|Approve)$/u }));
    return view;
  };

  const applied = (intervals: string) => ({
    status: "applied",
    changeId: CHANGE_ID,
    revisionNumber: 2,
    version: 4,
    intervals,
  });

  it("after Apply, the decided line says what intervals.icu has", async () => {
    for (const [intervals, said] of [
      ["written", "intervals.icu has it now."],
      [
        "written-later-weeks",
        "intervals.icu has the weeks already sent; later weeks get it when they go out.",
      ],
      ["later-weeks", "It goes to intervals.icu when its week goes out."],
      ["waiting", "It isn’t on intervals.icu yet."],
      ["not-connected", "intervals.icu isn’t connected, so nothing was sent."],
      ["unchanged", "Nothing on intervals.icu changed."],
    ] as const) {
      const { container, unmount } = await applyWith(FULL, applied(intervals));
      await showPlan(planWith({ decided: [decided({})] }));
      expect(container.querySelector("[data-coach-card-line]")?.textContent).toContain(
        "Applied · Limit weekday duration",
      );
      expect(screen.getByRole("status").textContent).toBe(said);
      unmount();
    }
  });

  it("the intervals.icu note lands in a live region that was there before Apply", async () => {
    chat.coach.answer = (method) =>
      method === "plan_change.apply" ? applied("written-later-weeks") : {};
    await showPlan(planWith({ pending: [FULL] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    await userEvent.click(screen.getByRole("button", { name: "Apply to Plan" }));
    await showPlan(planWith({ decided: [decided({})] }));
    const said = "intervals.icu has the weeks already sent; later weeks get it when they go out.";
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe(said);
    expect(screen.getByText(said, { ignore: "[role=status]" })).toBeVisible();
  });

  it("a decided line shown later, or after a relaunch, says nothing about intervals.icu", async () => {
    await showPlan(planWith({ decided: [decided({})] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a one-workout change says on intervals.icu only when it got there", async () => {
    const one = decided({
      shortDiff: ONE.diff.map(({ before, after }) => ({ before, after })),
      changedWorkouts: 1,
    });
    const written = await applyWith(ONE, applied("written"));
    await showPlan(planWith({ decided: [one] }));
    expect(written.container.textContent).toBe(
      "Approved · Friday’s Easy ride is 30 min on intervals.icuUndo",
    );
    written.unmount();
    const waiting = await applyWith(ONE, applied("waiting"));
    await showPlan(planWith({ decided: [one], calendarConnected: true }));
    expect(waiting.container.querySelector("[data-coach-card-line]")?.textContent).toBe(
      "Approved · Friday’s Easy ride is 30 minUndo",
    );
    expect(screen.getByRole("status").textContent).toBe("It isn’t on intervals.icu yet.");
  });

  it("a refused Apply says why on the card and keeps it", async () => {
    for (const [reason, said] of [
      ["stale-version", "Your Plan changed after this preview, so ask the coach for a fresh one."],
      [
        "event-source-changed",
        "The race changed in intervals.icu, so ask the coach for a fresh preview.",
      ],
      ["ftp-sources-changed", "Your FTP changed, so ask the coach for a fresh preview."],
      [
        "race-window",
        "Only lighter training is allowed this close to your race, so nothing changed.",
      ],
      ["not-pending", "This change is no longer waiting, so nothing changed."],
      ["day-changed", "The day changed while this was open, so ask the coach for today again."],
      ["not-eligible", "This workout no longer fits your Plan, so nothing changed."],
      ["command-conflict", "Couldn’t apply this change, so your Plan stays the same."],
    ] as const) {
      const { unmount } = await applyWith(FULL, { status: "rejected", reason });
      expect(within(card()).getByRole("alert").textContent).toBe(said);
      expect(within(card()).getByRole("button", { name: "Apply to Plan" })).toBeTruthy();
      unmount();
    }
  });

  it("a refused Apply still says why when the change closed meanwhile", async () => {
    await applyWith(FULL, { status: "rejected", reason: "stale-version" });
    await showPlan(planWith({ decided: [decided({ status: "superseded", undo: null })] }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Your Plan changed after this preview, so ask the coach for a fresh one.",
    );
  });

  it("an Undo refused because synced training is old says so under the line", async () => {
    chat.coach.answer = (method) =>
      method === "plan_change.preview" ? { status: "rejected", reason: "sync-stale" } : {};
    await showPlan(planWith({ decided: [decided({})] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("status").textContent).toBe(
      "Not applied: your synced training is more than 24 hours old.Sync your training data, then apply this change here.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an Undo refused near the race says why under the line", async () => {
    chat.coach.answer = (method) =>
      method === "plan_change.preview"
        ? {
            status: "rejected",
            reason: "race-window",
            window: { start: "2031-05-10", end: "2031-05-17" },
          }
        : {};
    await showPlan(planWith({ decided: [decided({})] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Only lighter training is allowed this close to your race, so nothing changed.",
    );
  });
});

describe("Plan Change focus in the new Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const showPlan = (plan: ChatPlan) =>
    act(() => chat.show(chatState({ plan } as Partial<ChatState>)));

  const textBox = () => {
    const box = document.createElement("textarea");
    box.id = "message";
    document.body.append(box);
    return box;
  };

  it("a card that arrives while the Chat is open takes focus on its heading", async () => {
    await showPlan(planWith({}));
    await showPlan(planWith({ pending: [FULL] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    expect(document.activeElement).toBe(
      within(card()).getByRole("heading", { name: "Limit weekday duration" }),
    );
  });

  it("a card that was there when the Chat opened leaves focus alone", async () => {
    await showPlan(planWith({ pending: [FULL] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    expect(document.activeElement).toBe(document.body);
  });

  it("a card that comes with a Plan sent after the first state leaves focus alone", async () => {
    await act(() => chat.show(chatState({ plan: null } as Partial<ChatState>)));
    await showPlan(planWith({ pending: [FULL] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    expect(document.activeElement).toBe(document.body);
  });

  it("a card does not take focus from a text box with words in it", async () => {
    const box = textBox();
    box.value = "and also";
    box.focus();
    await showPlan(planWith({}));
    await showPlan(planWith({ pending: [FULL] }));
    renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it("each button that closes the card gives focus back to the text box", async () => {
    const box = textBox();
    let decision = "";
    chat.coach.answer = (method, params) => {
      if (method === "plan.calendar") return { status: "change-approved" };
      if (method !== "plan_change.apply") return {};
      decision = String((params as { decision: string }).decision);
      return decision === "cancel"
        ? { status: "cancelled", changeId: CHANGE_ID, version: 4 }
        : {
            status: "applied",
            changeId: CHANGE_ID,
            revisionNumber: 2,
            version: 4,
            intervals: "not-connected",
          };
    };
    for (const [change, button] of [
      [FULL, "Cancel"],
      [ONE, "Not now"],
      [FULL, "Apply to Plan"],
      [ONE, "Approve"],
      [KEPT, "Approve 2 changes"],
      [KEPT, "Approve, keep my Sat 17"],
    ] as const) {
      await showPlan(planWith({ pending: [change] }));
      const { unmount } = renderLocalized(<PlanChangeCard changeId={CHANGE_ID} />);
      await userEvent.click(screen.getByRole("button", { name: button }));
      await showPlan(
        planWith({
          decided: [decided({ status: decision === "cancel" ? "cancelled" : "applied" })],
        }),
      );
      expect(document.activeElement, button).toBe(box);
      unmount();
      box.blur();
    }
    box.remove();
  });
});
