import type {
  ChatPlan,
  ChatState,
  PlanCreationCardModel,
  PlanCreationLimitRule,
} from "@enduragent/coach-contract";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import type { CredentialRepair } from "../src/settings/credential-repair";
import { rendererPlatformProjection } from "../src/platform-copy";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { FlowCard } from "../src/ui/coach-chat/plan-creation/FlowCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { HISTORY_WEEK, SECOND_CANDIDATE_ID, planCreationCard } from "./plan-creation-fixtures";
import { READY_ONBOARDING } from "./onboarding-fixture";

type Card = PlanCreationCardModel;

const TIME_OFF: PlanCreationLimitRule = {
  kind: "time-off",
  start: "1998-12-24",
  end: "1998-12-27",
};
const HARD_SATURDAY: PlanCreationLimitRule = { kind: "hard-weekday", day: 6 };
const CONNECTED_WINDOW = { startDate: "1998-12-07", endDate: "1998-12-13" } as const;

function plan(creation: Card | null): ChatPlan {
  return {
    calendarConnected: true,
    changesPaused: null,
    creation,
    active: null,
    pending: [],
    decided: [],
  };
}

let chat: ReturnType<typeof startChatOnScreen>;
let answers: Record<string, (params: never) => unknown>;
let shown: Card | null;
let feedSeq = 0;

const sent = (method: string) =>
  chat.coach.calls.filter((call) => call.method === method).map(({ params }) => params);
const lastSet = () => sent("plan_creation.set").at(-1);

beforeEach(() => {
  chat = startChatOnScreen();
  shown = null;
  feedSeq = 0;
  answers = {
    "plan_creation.set": () => ({ status: "set", planCreation: shown }),
    "plan_creation.quick_change": () => ({ status: "set", planCreation: shown }),
  };
  chat.coach.answer = (method, params) => {
    const answer = answers[method];
    return answer === undefined ? new Promise(() => undefined) : answer(params as never);
  };
});

afterEach(() => {
  cleanup();
  chat.close();
  vi.useRealTimers();
  useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
});

async function show(card: Card, values: Partial<ChatState> = {}) {
  shown = card;
  renderLocalized(<FlowCard />);
  await act(() => chat.show(chatState({ plan: plan(card), ...values })));
  return userEvent.setup();
}

async function saved(): Promise<void> {
  if (shown === null) return;
  const last = lastSet() as
    | { key: "overrides"; value: Card["overrides"] }
    | { key: "week"; value: Card["week"]["value"] }
    | undefined;
  shown = {
    ...shown,
    version: shown.version + 1,
    ...(last?.key === "overrides" ? { overrides: last.value } : {}),
    ...(last?.key === "week" ? { week: { ...shown.week, value: last.value } } : {}),
  };
  const next = shown;
  await act(async () =>
    chat.send({
      kind: "change",
      epoch: "a",
      seq: (feedSeq += 1),
      change: { kind: "plan", plan: plan(next), planPlaces: [] },
    }),
  );
}

const limitsButton = () => {
  const button = document.querySelector<HTMLButtonElement>(
    '[data-usage="plan-creation.limits.continue"]',
  );
  if (button === null) throw new TypeError("the limits step has no button to go on");
  return button;
};

const PICK_LINE = "You pick your rides day by day in Chat.";

function draftOf(overrides: Partial<NonNullable<Card["draft"]>>): NonNullable<Card["draft"]> {
  const { draft } = planCreationCard("draft");
  if (draft === null) throw new TypeError("the fixture has no Draft");
  return { ...draft, ...overrides };
}

const basePlan = () =>
  draftOf({
    goal: { kind: "event", name: "Valley Gran Fondo", date: "1999-07-04" },
    spanKind: "Base Plan",
    computedWeeks: 30,
  });

const step = (name: string) => document.querySelector<HTMLElement>(`[data-parity="step.${name}"]`);

async function withFirstDay<T>(day: 1 | 7, run: () => Promise<T>): Promise<T> {
  const auth = Object.getOwnPropertyDescriptor(window, "enduragentAuth");
  Object.defineProperty(window, "enduragentAuth", {
    configurable: true,
    value: {
      ...window.enduragentAuth,
      platform: { ...rendererPlatformProjection(), firstDayOfWeek: day },
    },
  });
  try {
    return await run();
  } finally {
    if (auth === undefined) Reflect.deleteProperty(window, "enduragentAuth");
    else Object.defineProperty(window, "enduragentAuth", auth);
  }
}

describe("the goal step", () => {
  it("picks a race from the calendar with one tap", async () => {
    const user = await show(planCreationCard("goal"));
    const races = screen.getByRole("radiogroup", { name: "Races" });
    expect(
      within(races)
        .getAllByRole("radio")
        .map((radio) => radio.textContent),
    ).toEqual([
      expect.stringContaining("Valley Gran Fondo"),
      expect.stringContaining("Spring Crit Series"),
      expect.stringContaining("Another event"),
    ]);
    await user.click(within(races).getByRole("radio", { name: /Spring Crit Series/u }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "goal",
        value: { kind: "event-candidate", candidateId: SECOND_CANDIDATE_ID },
      }),
    );
  });

  it("builds a focus goal from 8, 12 or another length of weeks", async () => {
    const user = await show(planCreationCard("goal"));
    const length = screen.getByRole("radiogroup", { name: "Plan length" });
    expect(within(length).getByRole("radio", { name: "8 weeks" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /^Climbing/u }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "goal",
        value: { kind: "focus", focus: "climbing", weeks: 8 },
      }),
    );

    await user.click(within(length).getByRole("radio", { name: "12 weeks" }));
    await user.click(screen.getByRole("button", { name: /^Endurance/u }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "goal",
        value: { kind: "focus", focus: "endurance", weeks: 12 },
      }),
    );

    await user.click(within(length).getByRole("radio", { name: "Other length, 4 to 24 weeks" }));
    const stepper = screen.getByRole("group", { name: "Plan length in weeks, 4 to 24" });
    expect(stepper).toHaveTextContent("10 weeks");
    await user.click(within(stepper).getByRole("button", { name: "One week more" }));
    expect(stepper).toHaveTextContent("11 weeks");
    await user.click(screen.getByRole("button", { name: /^Raise FTP/u }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "goal",
        value: { kind: "focus", focus: "raise-ftp", weeks: 11 },
      }),
    );
  });

  it("takes another event by name and date", async () => {
    const user = await show(planCreationCard("goal", { candidates: [] }));
    await user.click(screen.getByRole("radio", { name: /Another event/u }));
    const use = screen.getByRole("button", { name: "Use this event" });
    expect(use).toBeDisabled();
    await user.type(screen.getByLabelText("Event name"), "  Hill Climb ");
    await user.type(screen.getByLabelText("Event date"), "1999-03-14");
    await user.click(use);
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "goal",
        value: { kind: "event-manual", name: "Hill Climb", date: "1999-03-14" },
      }),
    );
  });
});

describe("the usual week step", () => {
  it("accepts the week filled in from history as it is", async () => {
    const user = await show(planCreationCard("week"));
    expect(
      screen.getByRole("img", { name: /Hours ridden in each of the last 6 weeks/u }),
    ).toBeVisible();
    expect(
      screen.getByText("Filled in from the hours you rode each week on intervals.icu."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "week", value: HISTORY_WEEK }));
  });

  it("names a longest ride under an hour in minutes", async () => {
    const model = planCreationCard("week");
    const history = { ...model.week.history!, longestRideSeconds: 2_700 };
    await show({ ...model, week: { ...model.week, history } });
    expect(screen.getByText("Your longest ride in those weeks was 45 min.")).toBeVisible();
  });

  it("marks a changed week as the athlete's and hides ride days when they change", async () => {
    const user = await show(planCreationCard("week"));
    const hours = screen.getByRole("group", { name: "Hours a week" });
    await user.click(within(hours).getByRole("button", { name: "More" }));
    expect(hours).toHaveTextContent("7 h 30");
    await user.click(
      screen.getByRole("checkbox", { name: "My ride days change from week to week" }),
    );
    expect(screen.queryByRole("group", { name: "Ride days" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "week",
        value: {
          mode: "flexible",
          weeklyHoursLimit: 7.5,
          longestWorkoutHours: 3,
          baseline: "regular",
          source: { kind: "athlete" },
        },
      }),
    );
  });

  it("says no training data is connected when intervals.icu is not connected", async () => {
    const empty = planCreationCard("week");
    await show({
      ...empty,
      week: { ...empty.week, prefill: null, history: null, evidence: null },
      ftp: { kind: "none", reason: "not-connected" },
      calendarWindow: null,
    });
    expect(
      screen.getByText("Pick a starting week; no training data is connected yet."),
    ).toBeVisible();
    expect(screen.queryByText(/intervals\.icu has no rides/u)).toBeNull();
  });

  it("offers starting weeks when intervals.icu has no recent rides", async () => {
    const empty = planCreationCard("week");
    const user = await show({
      ...empty,
      week: { ...empty.week, prefill: null, history: null, evidence: null },
      calendarWindow: CONNECTED_WINDOW,
    });
    expect(
      screen.getByText("Pick a starting week; intervals.icu has no rides from the last 6 weeks."),
    ).toBeVisible();
    const presets = screen.getByRole("radiogroup", { name: "Starting week" });
    const continueButton = screen.getByRole("button", { name: "Continue" });
    await user.click(within(presets).getAllByRole("radio")[0]!);
    expect(continueButton).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Most weeks" }));
    expect(continueButton).toBeEnabled();
    await user.click(continueButton);
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "week",
        value: {
          mode: "fixed",
          baseline: "regular",
          source: { kind: "preset", preset: expect.any(String) },
        },
      }),
    );
  });

  it("orders the ride days from the athlete's first day of the week", async () => {
    await withFirstDay(7, async () => {
      const empty = planCreationCard("week");
      const user = await show({
        ...empty,
        week: { ...empty.week, prefill: null, history: null, evidence: null },
      });
      await user.click(screen.getByRole("radio", { name: /Set my own/u }));
      const own = screen.getByRole("group", { name: "Your own week" });
      const days = within(own)
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("aria-pressed"))
        .map((button) => button.getAttribute("aria-label") ?? button.textContent);
      expect(days).toEqual([
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
      ]);
    });
  });

  it("asks for ride days in a fixed week of your own, and not in a flexible one", async () => {
    const empty = planCreationCard("week");
    const user = await show({
      ...empty,
      week: { ...empty.week, prefill: null, history: null, evidence: null },
    });
    await user.click(screen.getByRole("radio", { name: /Set my own/u }));
    const own = screen.getByRole("group", { name: "Your own week" });
    const continueButton = screen.getByRole("button", { name: "Continue" });
    await user.click(within(own).getByRole("button", { name: "More" }));
    await user.click(within(own).getByRole("button", { name: "Longer" }));
    await user.click(screen.getByRole("radio", { name: "Some weeks" }));
    expect(continueButton).toBeDisabled();

    const tuesday = within(own).getByRole("button", { name: /Tuesday/u });
    await user.click(tuesday);
    expect(tuesday).toHaveAttribute("aria-pressed", "true");
    expect(continueButton).toBeEnabled();
    await user.click(tuesday);
    expect(continueButton).toBeDisabled();

    await user.click(within(own).getByRole("checkbox"));
    expect(continueButton).toBeEnabled();
    await user.click(continueButton);
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "week",
        value: {
          mode: "flexible",
          weeklyHoursLimit: 6,
          longestWorkoutHours: 2,
          baseline: "occasional",
          source: { kind: "athlete" },
        },
      }),
    );
  });

  it("goes back to change the goal from the answered row", async () => {
    const user = await show(planCreationCard("week"));
    await user.click(screen.getByRole("button", { name: "Change goal" }));
    expect(step("goal")).not.toBeNull();
  });
});

describe("the limits step", () => {
  it("turns typed limits into removable chips and keeps the words it could not use", async () => {
    answers["plan_creation.read_limits"] = () => ({
      status: "read",
      rules: [TIME_OFF, HARD_SATURDAY],
      unmatched: ["only gravel"],
    });
    answers["plan_creation.preview"] = () => ({
      status: "previewed",
      draft: planCreationCard("draft").draft,
    });
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Away 24 to 27 Dec, no hard Saturdays, only gravel{Enter}");
    await waitFor(() =>
      expect(sent("plan_creation.read_limits")).toEqual([
        { text: "Away 24 to 27 Dec, no hard Saturdays, only gravel" },
      ]),
    );
    const list = await screen.findByRole("list", { name: "Limits in this Plan" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByText("Only these limits are kept, never the words you typed."),
    ).toBeVisible();
    expect(screen.getByText("Not used: only gravel")).toBeVisible();
    expect(await screen.findByText("2 limits added.")).toBeVisible();

    await user.click(within(list).getAllByRole("button", { name: /^Remove / })[0]!);
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({ key: "limits", value: { rules: [HARD_SATURDAY] } }),
    );
  });

  it("offers Skip with no limits and seeds the field from a quick chip", async () => {
    const user = await show(planCreationCard("limits"));
    expect(screen.queryByRole("list", { name: "Limits in this Plan" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "+ Days away" }));
    const field = screen.getByLabelText("Limits to plan around");
    expect(field).toHaveValue("Away from ");
    expect(field).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "limits", value: { rules: [] } }));
  });

  it("names a limit under an hour in minutes in its chip", async () => {
    const rules: PlanCreationLimitRule[] = [
      { kind: "max-duration", minutes: 45 },
      { kind: "weekday-duration", day: 3, minutes: 45 },
      { kind: "max-duration", minutes: 90 },
    ];
    answers["plan_creation.read_limits"] = () => ({ status: "read", rules, unmatched: [] });
    const user = await show(planCreationCard("limits"));
    await user.type(screen.getByLabelText("Limits to plan around"), "Short rides{Enter}");
    const list = await screen.findByRole("list", { name: "Limits in this Plan" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((chip) => chip.textContent),
    ).toEqual(["Rides up to 45 min", "Up to 45 min every Wed", "Rides up to 1 h 30"]);
  });

  it("says when typed limits could not be read", async () => {
    answers["plan_creation.read_limits"] = () => {
      throw new Error("could not read");
    };
    const user = await show(planCreationCard("limits"));
    await user.type(screen.getByLabelText("Limits to plan around"), "Sore knee{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Those limits could not be read. Try again in other words.",
    );
  });

  it("reads the words left in the field before it goes on, and shows the limit first", async () => {
    answers["plan_creation.read_limits"] = () => ({
      status: "read",
      rules: [TIME_OFF],
      unmatched: [],
    });
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Away 24 to 27 Dec");
    await user.click(limitsButton());
    await waitFor(() =>
      expect(sent("plan_creation.read_limits")).toEqual([{ text: "Away 24 to 27 Dec" }]),
    );
    const list = await screen.findByRole("list", { name: "Limits in this Plan" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(field).toHaveValue("");
    expect(sent("plan_creation.set"), "nothing is confirmed before it is shown").toEqual([]);

    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({ key: "limits", value: { rules: [TIME_OFF] } }),
    );
  });

  it("reads words added after the first limit before it goes on", async () => {
    let rules: PlanCreationLimitRule[] = [TIME_OFF];
    answers["plan_creation.read_limits"] = () => ({ status: "read", rules, unmatched: [] });
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Away 24 to 27 Dec{Enter}");
    const list = await screen.findByRole("list", { name: "Limits in this Plan" });
    rules = [HARD_SATURDAY];
    await user.type(field, "No hard Saturdays");
    await user.click(limitsButton());
    await waitFor(() =>
      expect(sent("plan_creation.read_limits").at(-1)).toEqual({ text: "No hard Saturdays" }),
    );
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(sent("plan_creation.set"), "nothing is confirmed before it is shown").toEqual([]);
  });

  it("names the button for the words that wait, and only for them", async () => {
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    expect(limitsButton()).toHaveTextContent("Skip");
    await user.type(field, "   ");
    expect(limitsButton()).toHaveTextContent("Skip");
    await user.click(screen.getByRole("button", { name: "+ Days away" }));
    expect(limitsButton(), "an untouched starter says nothing yet").toHaveTextContent("Skip");
    await user.type(field, "24 to 27 Dec");
    expect(limitsButton()).toHaveTextContent("Add limits");
    await user.clear(field);
    expect(limitsButton()).toHaveTextContent("Skip");
  });

  it("keeps the words after a failed read, says why, and then lets the athlete go on", async () => {
    answers["plan_creation.read_limits"] = () => {
      throw new Error("could not read");
    };
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Sore knee");
    await user.click(limitsButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Those limits could not be read.");
    expect(field).toHaveValue("Sore knee");
    expect(sent("plan_creation.set")).toEqual([]);
    expect(limitsButton()).toHaveTextContent("Skip");
    await user.click(limitsButton());
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "limits", value: { rules: [] } }));
  });

  it("keeps words that hold no limit and says so", async () => {
    answers["plan_creation.read_limits"] = () => ({
      status: "read",
      rules: [],
      unmatched: ["I like gravel"],
    });
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "I like gravel{Enter}");
    await waitFor(() => expect(sent("plan_creation.read_limits")).toHaveLength(1));
    expect(await screen.findByRole("alert")).toHaveTextContent("Those limits could not be read.");
    expect(field).toHaveValue("I like gravel");
  });

  it("offers to add the words again once they are changed after a failed read", async () => {
    answers["plan_creation.read_limits"] = () => ({ status: "failed" });
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Sore knee{Enter}");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(limitsButton()).toHaveTextContent("Skip");
    await user.type(field, " until 20 Dec");
    expect(limitsButton()).toHaveTextContent("Add limits");
    await user.click(limitsButton());
    await waitFor(() =>
      expect(sent("plan_creation.read_limits").at(-1)).toEqual({ text: "Sore knee until 20 Dec" }),
    );
  });

  it("says Reading and takes no other words while the coach reads", async () => {
    let answer: (value: unknown) => void = () => undefined;
    answers["plan_creation.read_limits"] = () => new Promise((resolve) => (answer = resolve));
    const user = await show(planCreationCard("limits"));
    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Away 24 to 27 Dec");
    await user.click(limitsButton());
    await waitFor(() => expect(limitsButton()).toHaveTextContent("Reading…"));
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    expect(field).toBeDisabled();
    expect(field).toHaveValue("Away 24 to 27 Dec");
    await user.click(limitsButton());
    await act(async () => answer({ status: "read", rules: [TIME_OFF], unmatched: [] }));
    expect(await screen.findByRole("list", { name: "Limits in this Plan" })).toBeVisible();
    expect(field).toBeEnabled();
    expect(field).toHaveValue("");
    expect(limitsButton()).toHaveTextContent("Continue");
    expect(limitsButton(), "the button keeps the keyboard focus").toHaveFocus();
    expect(sent("plan_creation.read_limits")).toHaveLength(1);
    expect(sent("plan_creation.set")).toEqual([]);
  });

  it.each([
    { state: "read at once", answer: { status: "read", rules: [TIME_OFF], unmatched: [] } },
    { state: "failed at once", answer: { status: "failed" } },
  ])("takes two quick presses as one: $state", async ({ answer }) => {
    answers["plan_creation.read_limits"] = () => answer;
    const user = await show(planCreationCard("limits"));
    await user.type(screen.getByLabelText("Limits to plan around"), "Away 24 to 27 Dec");
    await user.dblClick(limitsButton());
    await waitFor(() => expect(limitsButton()).not.toHaveTextContent(/Reading…|Add limits/u));
    expect(sent("plan_creation.read_limits")).toHaveLength(1);
    expect(sent("plan_creation.set"), "the result shows before the step goes on").toEqual([]);
  });

  it("still lets an athlete without an AI skip the step with words in the field", async () => {
    useEnduragentStore.setState({
      onboarding: {
        ...READY_ONBOARDING,
        readiness: { provider: false, trainingData: false },
      },
    });
    const user = await show(planCreationCard("limits"));
    await user.type(screen.getByLabelText("Limits to plan around"), "Sore knee");
    expect(limitsButton()).toHaveTextContent("Skip");
    await user.click(limitsButton());
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "limits", value: { rules: [] } }));
    expect(sent("plan_creation.read_limits")).toEqual([]);
  });

  it("calls the Draft below the limits a base Plan when the race comes after it", async () => {
    answers["plan_creation.preview"] = () => ({ status: "previewed", draft: basePlan() });
    await show(planCreationCard("limits"));
    const summary = await screen.findByRole("article", { name: "Draft Plan, updated" });
    expect(summary).not.toHaveTextContent("weeks to Valley Gran Fondo");
    expect(summary).toHaveTextContent("3-week base Plan");
    expect(summary).toHaveTextContent(
      "This base Plan ends Sun 27 Dec; Valley Gran Fondo comes later, on Sun 4 Jul.",
    );
  });

  it("returns to the goal or week from their answered rows", async () => {
    const user = await show(planCreationCard("limits"));
    await user.click(screen.getByRole("button", { name: "Change week" }));
    expect(step("week")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Change goal" }));
    expect(step("goal")).not.toBeNull();
  });

  const NO_AI = { ...READY_ONBOARDING, readiness: { provider: false, trainingData: false } };
  it.each([
    { state: "no AI (the Setup row or the reply chooses)", onboarding: NO_AI, shown: true },
    {
      state: "an OpenRouter sign-in in flight",
      onboarding: {
        ...NO_AI,
        openRouter: {
          ...NO_AI.openRouter,
          signIn: { phase: "waiting-for-browser" as const, operationId: "op-1" },
        },
      },
      shown: false,
    },
    {
      state: "setup status unavailable",
      onboarding: {
        ...CLOSED_ONBOARDING,
        initialized: true,
        loading: false,
        loadUnavailable: true,
      },
      shown: false,
    },
  ])("says to choose an AI below only when there is one to choose: $state", async (row) => {
    useEnduragentStore.setState({ onboarding: row.onboarding as never });
    await show(planCreationCard("limits"));
    const limits = step("limits");
    if (limits === null) throw new TypeError("limits step missing");
    const line = within(limits).queryByText(
      "Choose an AI below to turn typed limits into chips, or skip this step.",
    );
    expect(line !== null, "the line shows").toBe(row.shown);
    expect(within(limits).queryByRole("button", { name: "Choose AI" })).toBeNull();
    expect(within(limits).getByRole("button", { name: "Skip" })).toBeEnabled();
  });

  const CHOOSE_LINE = "Choose an AI below to turn typed limits into chips, or skip this step.";
  const WORKING_AI_LINE = "Your coach needs a working AI to read these limits.";
  const USED_UP_FREE_COACH = {
    ...FREE_COACH_SIGNED_OUT,
    state: "out-of-credits",
    selected: true,
    credits: 0,
    usedBefore: true,
  } as const;
  const GOOGLE_SIGN_IN = {
    ...FREE_COACH_SIGNED_OUT,
    signIn: { phase: "waiting-for-browser" },
  } as const;
  const OPENROUTER_SIGN_IN = {
    ...NO_AI,
    openRouter: {
      ...NO_AI.openRouter,
      signIn: { phase: "waiting-for-browser" as const, operationId: "op-1" },
    },
  };

  interface AiCase {
    readonly state: string;
    readonly onboarding: typeof READY_ONBOARDING;
    readonly freeCoach?: ChatState["freeCoach"];
    readonly repair?: CredentialRepair;
  }

  function useAi(row: AiCase): void {
    const { settings } = useEnduragentStore.getState();
    useEnduragentStore.setState({
      onboarding: row.onboarding,
      settings: {
        ...settings,
        credentials: { status: "closed", repairCredential: row.repair ?? null },
      },
    });
  }

  const showWithAi = (row: AiCase) => {
    useAi(row);
    return show(
      planCreationCard("limits"),
      row.freeCoach === undefined ? {} : { freeCoach: row.freeCoach },
    );
  };

  afterEach(() => useAi({ state: "as before", onboarding: READY_ONBOARDING }));

  it.each<AiCase>([
    {
      state: "the free coach is used up and there is no key",
      onboarding: NO_AI,
      freeCoach: USED_UP_FREE_COACH,
    },
    { state: "an OpenRouter sign-in is running", onboarding: OPENROUTER_SIGN_IN },
    {
      state: "a Google sign-in for the free coach is running",
      onboarding: NO_AI,
      freeCoach: GOOGLE_SIGN_IN,
    },
    {
      state: "the saved AI needs repair and still counts as ready",
      onboarding: READY_ONBOARDING,
      repair: "anthropic",
    },
    {
      state: "the saved AI needs repair and is not ready",
      onboarding: NO_AI,
      repair: "anthropic",
    },
    {
      state: "the app still reconnects the saved AI",
      onboarding: NO_AI,
      repair: { retrying: "anthropic", failedResends: 0 },
    },
  ])("says that the words need a working AI while they wait: $state", async (row) => {
    const user = await showWithAi(row);
    const field = screen.getByLabelText("Limits to plan around");
    expect(screen.queryByText(WORKING_AI_LINE), "no words wait yet").toBeNull();

    await user.type(field, "Sore knee");
    expect(screen.getByText(WORKING_AI_LINE)).toBeVisible();
    expect(screen.queryByText(CHOOSE_LINE), "there is no AI to choose below").toBeNull();
    expect(limitsButton()).toHaveTextContent("Skip");
    expect(limitsButton()).toBeEnabled();

    await user.clear(field);
    expect(screen.queryByText(WORKING_AI_LINE)).toBeNull();
    await user.type(field, "   ");
    expect(screen.queryByText(WORKING_AI_LINE), "blanks are no words").toBeNull();

    await user.click(screen.getByRole("button", { name: "+ Days away" }));
    expect(field).toHaveValue("Away from ");
    expect(screen.queryByText(WORKING_AI_LINE), "an untouched starter").toBeNull();
    await user.type(field, "24 to 27 Dec");
    expect(screen.getByText(WORKING_AI_LINE)).toBeVisible();

    await user.click(limitsButton());
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "limits", value: { rules: [] } }));
    expect(sent("plan_creation.read_limits")).toEqual([]);
  });

  it.each<AiCase & { readonly choose: boolean }>([
    { state: "a working AI", onboarding: READY_ONBOARDING, choose: false },
    {
      state: "a working AI while intervals.icu needs repair",
      onboarding: READY_ONBOARDING,
      repair: "intervals-icu",
      choose: false,
    },
    { state: "no AI, with one to choose below", onboarding: NO_AI, choose: true },
    {
      state: "a setup status that the app could not load",
      onboarding: {
        ...CLOSED_ONBOARDING,
        initialized: true,
        loading: false,
        loadUnavailable: true,
      },
      choose: false,
    },
    {
      state: "a setup status that the app still loads",
      onboarding: { ...CLOSED_ONBOARDING, loading: true },
      choose: false,
    },
  ])("does not ask for a working AI with $state", async (row) => {
    const user = await showWithAi(row);
    await user.type(screen.getByLabelText("Limits to plan around"), "Sore knee");
    expect(screen.queryByText(WORKING_AI_LINE)).toBeNull();
    expect(screen.queryByText(CHOOSE_LINE) !== null).toBe(row.choose);
  });

  it("does not ask for a working AI about words that the coach reads now", async () => {
    answers["plan_creation.read_limits"] = () => new Promise(() => undefined);
    const user = await show(planCreationCard("limits"));
    await user.type(screen.getByLabelText("Limits to plan around"), "Sore knee");
    await user.click(limitsButton());
    await waitFor(() => expect(limitsButton()).toHaveTextContent("Reading…"));
    act(() => useAi({ state: "a sign-in started", onboarding: OPENROUTER_SIGN_IN }));
    expect(screen.queryByText(WORKING_AI_LINE)).toBeNull();
  });
});

describe("the Draft", () => {
  it("shows the live Draft with its answers, quick changes and activation", async () => {
    const model = planCreationCard("draft", { limits: { rules: [HARD_SATURDAY] } });
    const user = await show(model);
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(within(draft).getByText("Not active yet")).toBeVisible();
    expect(within(draft).getByRole("group", { name: "Edit the Draft" })).toBeVisible();

    await user.click(within(draft).getByRole("button", { name: "One less hard day" }));
    await waitFor(() => expect(sent("plan_creation.quick_change")).toHaveLength(1));
    await user.click(within(draft).getByRole("button", { name: "Start a week later" }));
    await waitFor(() =>
      expect(
        sent("plan_creation.quick_change").map((params) => (params as { change: string }).change),
      ).toEqual(["one-less-hard-day", "start-a-week-later"]),
    );

    await user.click(within(draft).getByRole("button", { name: "Activate Plan" }));
    expect(await screen.findByRole("dialog", { name: "Activate Plan?" })).toBeVisible();
  });

  it("opens each answered step from Your answers", async () => {
    const model = planCreationCard("draft", { limits: { rules: [HARD_SATURDAY] } });
    for (const [index, name] of (["goal", "week", "limits"] as const).entries()) {
      const user = await show(model);
      const answersCard = screen.getByRole("article", { name: "Your answers" });
      await user.click(within(answersCard).getAllByRole("button", { name: "Change" })[index]!);
      expect(step(name), name).not.toBeNull();
      cleanup();
    }
  });

  it("says Calendar updates wait for intervals.icu when it is not connected", async () => {
    await show(planCreationCard("draft", { calendarWindow: null }));
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(draft).toHaveTextContent("Calendar updates wait until intervals.icu is connected.");
    expect(draft).not.toHaveTextContent("go to intervals.icu after you approve them");
  });

  it("keeps the approve footer when intervals.icu is connected", async () => {
    await show(planCreationCard("draft", { calendarWindow: CONNECTED_WINDOW }));
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(draft).toHaveTextContent("Weeks 1 and 2 go to intervals.icu after you approve them.");
    expect(draft).not.toHaveTextContent("Calendar updates wait");
  });

  it("calls a Draft that ends before the race a base Plan and says when each comes", async () => {
    await show(planCreationCard("draft", { draft: basePlan() }));
    const title = screen.getByRole("heading", { level: 3 });
    expect(title).not.toHaveTextContent("weeks to Valley Gran Fondo");
    expect(title).toHaveTextContent("3-week base Plan");
    expect(screen.getByRole("article", { name: "3-week base Plan" })).toHaveTextContent(
      "This base Plan ends Sun 27 Dec; Valley Gran Fondo comes later, on Sun 4 Jul.",
    );
  });

  it("does not promise Weeks 1 and 2 to intervals.icu when the ride days change", async () => {
    await show(
      planCreationCard("draft", {
        draft: draftOf({ mode: "flexible" }),
        calendarWindow: CONNECTED_WINDOW,
      }),
    );
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(draft).not.toHaveTextContent("Weeks 1 and 2 go to intervals.icu");
    expect(draft).toHaveTextContent("Nothing goes to intervals.icu until you approve.");
  });

  it("names a limit under an hour in minutes in its answers", async () => {
    const rules: PlanCreationLimitRule[] = [
      { kind: "weekday-duration", day: 3, minutes: 45 },
      { kind: "max-duration", minutes: 90, end: "1998-12-20" },
    ];
    await show(planCreationCard("draft", { limits: { rules } }));
    expect(screen.getByRole("article", { name: "Your answers" })).toHaveTextContent(
      "Up to 45 min every Wed and Rides up to 1 h 30 until Sun 20 Dec",
    );
  });

  it("offers Add for limits when none were given", async () => {
    const user = await show(planCreationCard("draft"));
    const answersCard = screen.getByRole("article", { name: "Your answers" });
    expect(answersCard).toHaveTextContent("LimitsNone");
    await user.click(within(answersCard).getByRole("button", { name: "Add" }));
    expect(step("limits")).not.toBeNull();
  });

  it("explains a Draft with no workouts and offers no activation", async () => {
    await show(
      planCreationCard("draft", {
        draft: null,
        draftProblem: { reason: "no-workouts", explanation: "Your limits leave no room to ride." },
        quickChanges: [],
      }),
    );
    const draft = screen.getByRole("article", { name: "No workouts fit this Draft" });
    expect(draft).toHaveTextContent("Your limits leave no room to ride.");
    expect(within(draft).queryByRole("button", { name: "Activate Plan" })).toBeNull();
    expect(within(draft).getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("shows the app's own words, not the builder's, for a Draft with no workouts", async () => {
    const explanation =
      "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.";
    await show(
      planCreationCard("draft", {
        draft: null,
        draftProblem: { reason: "no-workouts", explanation },
        quickChanges: [],
      }),
    );
    expect(document.body).not.toHaveTextContent(explanation);
    expect(
      screen.getByText(
        "No workouts fit in this Plan under your limits, so edit the limits to continue.",
      ),
    ).toBeVisible();
  });

  it("returns to the Draft from a reopened step", async () => {
    const user = await show(planCreationCard("draft"));
    const answersCard = screen.getByRole("article", { name: "Your answers" });
    await user.click(within(answersCard).getAllByRole("button", { name: "Change" })[1]!);
    expect(screen.getByRole("heading", { name: /Your usual week/u })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back to Draft" }));
    expect(screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" })).toBeVisible();
  });
});

describe("the Draft chips", () => {
  async function openChip(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
    const chips = screen.getByRole("group", { name: "Edit the Draft" });
    await user.click(within(chips).getByRole("button", { name }));
    return screen.findByRole("dialog");
  }

  it("changes the weekly hours and undoes back to the week from history", async () => {
    const user = await show(planCreationCard("draft"));
    const popover = await openChip(user, /^Up to 7 h a week/u);
    expect(popover).toHaveTextContent("Your three fullest weeks on intervals.icu averaged 7 h.");
    const undo = within(popover).getByRole("button", { name: "Back to 7 h" });
    expect(undo).toBeDisabled();
    await user.click(within(popover).getByRole("button", { name: "More" }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "week",
        value: { ...HISTORY_WEEK, weeklyHoursLimit: 7.5, source: { kind: "athlete" } },
      }),
    );
    await saved();
    expect(undo).toBeEnabled();
    await user.click(undo);
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "week", value: HISTORY_WEEK }));
  });

  it("toggles ride days and the longest ride, each with its own Undo", async () => {
    const user = await show(planCreationCard("draft"));
    const popover = await openChip(user, /Tue/u);
    await user.click(within(popover).getByRole("button", { name: /Monday/u }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "week",
        value: { ...HISTORY_WEEK, usableWeekdays: [1, 2, 4, 6, 7], source: { kind: "athlete" } },
      }),
    );
    await saved();
    await user.click(within(popover).getByRole("button", { name: "Back to your ride days" }));
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "week", value: HISTORY_WEEK }));
    await saved();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const longest = await openChip(user, /^Longest 3 h/u);
    await user.click(within(longest).getByRole("button", { name: "Shorter" }));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "week",
        value: { ...HISTORY_WEEK, longestWorkoutHours: 2.5, source: { kind: "athlete" } },
      }),
    );
    await saved();
    await user.click(within(longest).getByRole("button", { name: "Back to 3 h" }));
    await waitFor(() => expect(lastSet()).toMatchObject({ key: "week", value: HISTORY_WEEK }));
  });

  async function typeFtp(user: ReturnType<typeof userEvent.setup>) {
    const popover = await openChip(user, /^FTP 248 W/u);
    await user.click(within(popover).getByRole("radio", { name: /Type a number/u }));
    const watts = within(popover).getByRole("textbox", { name: "FTP in watts" });
    await user.type(watts, "20{Enter}");
    expect(within(popover).getByRole("alert")).toHaveTextContent(
      "Enter whole watts from 50 to 600.",
    );
    expect(sent("plan_creation.set")).toEqual([]);
    await user.clear(watts);
    await user.type(watts, "260{Enter}");
    await waitFor(() =>
      expect(lastSet()).toMatchObject({
        key: "overrides",
        value: { ftp: { kind: "typed", watts: 260 } },
      }),
    );
    await saved();
    return popover;
  }

  it("types an FTP and rejects watts out of range", async () => {
    await typeFtp(await show(planCreationCard("draft")));
    expect(sent("plan_creation.set")).toHaveLength(1);
  });

  it("removes only the FTP override on Undo", async () => {
    const user = await show(
      planCreationCard("draft", { overrides: { start: "1998-12-14", ftp: { kind: "by-feel" } } }),
    );
    const popover = await openChip(user, /^FTP by feel/u);
    await user.click(within(popover).getByRole("button", { name: "Back to 248 W" }));
    await waitFor(() =>
      expect(lastSet()).toEqual(
        expect.objectContaining({ key: "overrides", value: { start: "1998-12-14" } }),
      ),
    );
  });

  it("starts the month and its words on the athlete's first day of the week", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(1998, 11, 1, 12));
    await withFirstDay(7, async () => {
      const user = await show(planCreationCard("draft"));
      const popover = await openChip(user, /^Starts /u);
      expect(popover).toHaveTextContent("The first day of your next week.");
      expect(popover).not.toHaveTextContent("The next Monday");
      const month = within(popover).getByRole("group", { name: "December 1998" });
      const cells = Array.from(month.children);
      expect(cells.slice(0, 2).map((cell) => cell.textContent)).toEqual(["S", "M"]);
      expect(cells.slice(7).findIndex((cell) => cell.textContent === "1")).toBe(2);
    });
  });

  it("moves the start to another day before the event and back to the default", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(1998, 11, 1, 12));
    const user = await show(planCreationCard("draft", { overrides: { start: "1998-12-08" } }));
    const popover = await openChip(user, /^Starts /u);
    const month = within(popover).getByRole("group", { name: "December 1998" });
    const days = within(month).getAllByRole("button");
    const day = (date: number) => days.find((button) => button.textContent === String(date))!;
    expect(day(1)).toBeEnabled();
    expect(day(26)).toBeEnabled();
    expect(day(27)).toBeDisabled();
    expect(day(8)).toHaveAttribute("aria-pressed", "true");
    await user.click(day(14));
    await waitFor(() =>
      expect(lastSet()).toMatchObject({ key: "overrides", value: { start: "1998-12-14" } }),
    );
    await saved();
    await user.click(within(popover).getByRole("button", { name: /^Back to /u }));
    await waitFor(() =>
      expect(lastSet()).toEqual(expect.objectContaining({ key: "overrides", value: {} })),
    );
  });
});

describe("Activate and Discard", () => {
  it("Escape closes the Activate dialog, puts focus back on Activate Plan and activates nothing", async () => {
    const user = await show(planCreationCard("draft"));
    const trigger = screen.getByRole("button", { name: "Activate Plan" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Activate Plan?" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(sent("plan_creation.activate")).toEqual([]);
  });

  it.each([
    {
      state: "a first Plan",
      window: CONNECTED_WINDOW,
      note: "Nothing goes to intervals.icu until you approve.",
    },
    {
      state: "intervals.icu not connected",
      window: null,
      note: "Calendar updates wait until intervals.icu is connected.",
    },
  ])("says how rides are picked when the ride days change: $state", async (row) => {
    const user = await show(
      planCreationCard("draft", {
        draft: draftOf({ mode: "flexible" }),
        calendarWindow: row.window,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Activate Plan?" });
    expect(dialog).not.toHaveTextContent("your first two Training Weeks");
    expect(dialog).toHaveTextContent(PICK_LINE);
    expect(dialog).toHaveTextContent(row.note);
  });

  it("promises the first two Training Weeks when the ride days are fixed", async () => {
    const user = await show(planCreationCard("draft", { calendarWindow: CONNECTED_WINDOW }));
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Activate Plan?" });
    expect(dialog).toHaveTextContent(
      "Nothing goes to intervals.icu until you approve. The Calendar opens next with your first two Training Weeks.",
    );
    expect(dialog).not.toHaveTextContent(PICK_LINE);
  });

  it("Escape closes the Discard dialog, puts focus back on Discard and discards nothing", async () => {
    const user = await show(planCreationCard("week"));
    const discard = screen.getByRole("button", { name: "Discard" });
    await user.click(discard);
    expect(screen.getByRole("heading", { name: "Discard this Plan creation?" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Keep creating" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(discard).toHaveFocus());
    expect(sent("plan_creation.discard")).toEqual([]);
  });
});
