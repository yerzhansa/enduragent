import type {
  ListPlansResult,
  PlanCreationCardModel,
  PlanCreationLimitRule,
} from "@enduragent/coach-contract";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { LanguageProvider } from "@enduragent/i18n/react";
import { act, render as renderPlain, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanCreationLimitsEditor } from "../src/chat/plan-creation-flow";
import {
  EMPTY_CHAT_SURFACE,
  type ChatActions,
  type ChatSurfaceState,
} from "../src/state/chat-slice";
import { resetChatStream } from "../src/state/chat-stream";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { rendererPlatformProjection } from "../src/platform-copy";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render } from "./language-harness";
import { HISTORY_WEEK, SECOND_CANDIDATE_ID, planCreationCard } from "./plan-creation-fixtures";

function stubActions(): ChatActions {
  return {
    closePlanChange: vi.fn(),
    previewPlanChange: vi.fn(),
    applyPlanChange: vi.fn(),
    submit: vi.fn(async () => true),
    chooseAttachments: vi.fn(),
    pasteAttachment: vi.fn(),
    receiveAttachmentAdmissions: vi.fn(),
    saveAttachmentDraftText: vi.fn(),
    removeAttachment: vi.fn(),
    retryAttachment: vi.fn(),
    selectAttachmentWorkout: vi.fn(),
    retryPlanCreationLoad: vi.fn(),
    startPlanCreation: vi.fn(),
    setPlanCreation: vi.fn(),
    quickChangePlanCreation: vi.fn(),
    editPlanCreationStep: vi.fn(),
    readPlanCreationLimits: vi.fn(),
    removePlanCreationLimit: vi.fn(),
    confirmPlanCreationLimits: vi.fn(),
    openPlanCreation: vi.fn(),
    openPlanCreationDiscard: vi.fn(),
    cancelPlanCreationDiscard: vi.fn(),
    confirmPlanCreationDiscard: vi.fn(),
    openPlanCreationActivate: vi.fn(),
    cancelPlanCreationActivate: vi.fn(),
    confirmPlanCreationActivate: vi.fn(),
    stop: vi.fn(),
    removeQueued: vi.fn(),
    runQueuedCommand: vi.fn(),
    retryQueuedTurn: vi.fn(),
    retry: vi.fn(),
    discardRetry: vi.fn(),
    loadEarlier: vi.fn(),
    loadLater: vi.fn(),
    loadTimelineWindow: vi.fn(),
    searchTimeline: vi.fn(),
    listTimelineDays: vi.fn(),
    retryHydration: vi.fn(),
    retryMigration: vi.fn(),
    retryDecision: vi.fn(),
    retryFirstSync: vi.fn(),
    openOpenRouterCredits: vi.fn(),
    recheckHeldAi: vi.fn(),
    answerDecision: vi.fn(),
    skipDecision: vi.fn(),
  };
}

const TIME_OFF: PlanCreationLimitRule = {
  kind: "time-off",
  start: "1998-12-24",
  end: "1998-12-27",
};
const HARD_SATURDAY: PlanCreationLimitRule = { kind: "hard-weekday", day: 6 };

function library(active: string | null): ListPlansResult {
  return {
    calendarConnected: false,
    legacy: null,
    creation: null,
    closed: [],
    pendingChangeCheck: null,
    changesPaused: null,
    changes: [],
    active:
      active === null
        ? null
        : {
            planId: "00000000000000000000000003",
            version: 2,
            name: active,
            start: "1998-07-06",
            end: "1998-10-04",
            weeks: 12,
            status: "active",
            supportingEventCandidates: [],
            closeReason: null,
            closedAt: null,
            activatedAt: "1998-07-06",
            todayChoice: null,
            creationId: null,
            calendar: { status: "pending", window: null, currentThrough: null, error: null },
          },
  };
}

function setChat(patch: Partial<ChatSurfaceState>): void {
  act(() => {
    useEnduragentStore.setState({ chat: { ...useEnduragentStore.getState().chat, ...patch } });
  });
}

function show(model: PlanCreationCardModel, patch: Partial<ChatSurfaceState> = {}) {
  setChat({
    planCreation: model,
    planCreationLoaded: true,
    timeline: [{ kind: "plan-creation", model }],
    ...patch,
  });
  render(<ChatView />);
  return userEvent.setup();
}

function editor(patch: Partial<PlanCreationLimitsEditor> = {}): PlanCreationLimitsEditor {
  return {
    rules: [],
    unmatched: [],
    reading: false,
    readFailed: false,
    preview: null,
    ...patch,
  };
}

function composer(): HTMLTextAreaElement {
  const element = document.querySelector("textarea#message");
  if (!(element instanceof HTMLTextAreaElement)) throw new TypeError("composer missing");
  return element;
}

function card(): HTMLElement {
  return screen.getByRole("region", { name: "Plan creation" });
}

let actions: ChatActions;

beforeEach(() => {
  actions = stubActions();
  useEnduragentStore.setState({
    activeView: "chat",
    runtimeReady: true,
    chat: EMPTY_CHAT_SURFACE,
    firstSync: { status: "idle" },
    training: EMPTY_TRAINING_SURFACE,
    planLibrary: { status: "ready", value: library(null) },
    planSurface: { status: "loading", value: null },
    chatActions: actions,
    onboarding: READY_ONBOARDING,
  });
});

afterEach(() => {
  vi.useRealTimers();
  useEnduragentStore.setState({
    chat: EMPTY_CHAT_SURFACE,
    firstSync: { status: "idle" },
    training: EMPTY_TRAINING_SURFACE,
    planLibrary: { status: "loading", value: null },
    planSurface: { status: "loading", value: null },
    chatActions: null,
    onboarding: CLOSED_ONBOARDING,
  });
  resetChatStream();
});

const CONNECTED_WINDOW = { startDate: "1998-12-07", endDate: "1998-12-13" } as const;

describe("plan creation goal step", () => {
  it("names the step in the header and leaves the composer open", () => {
    show(planCreationCard("goal"));
    const header = document.querySelector("[data-page-header]");
    expect(header).toHaveTextContent("Plan creation · New Plan · Step 1 of 3. No Plan is active.");
    expect(within(header as HTMLElement).getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(
      within(card()).getByRole("heading", { name: /What are you training for\?/u }),
    ).toBeVisible();
    expect(composer()).toBeEnabled();
  });

  it("picks a race from the calendar with one tap", async () => {
    const user = show(planCreationCard("goal"));
    const races = within(card()).getByRole("radiogroup", { name: "Races" });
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
    expect(actions.setPlanCreation).toHaveBeenCalledWith({
      key: "goal",
      value: { kind: "event-candidate", candidateId: SECOND_CANDIDATE_ID },
    });
  });

  it("builds a focus goal from 8, 12 or another length of weeks", async () => {
    const user = show(planCreationCard("goal"));
    const length = within(card()).getByRole("radiogroup", { name: "Plan length" });
    expect(within(length).getByRole("radio", { name: "8 weeks" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /^Climbing/u }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "goal",
      value: { kind: "focus", focus: "climbing", weeks: 8 },
    });

    await user.click(within(length).getByRole("radio", { name: "12 weeks" }));
    await user.click(screen.getByRole("button", { name: /^Endurance/u }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "goal",
      value: { kind: "focus", focus: "endurance", weeks: 12 },
    });

    await user.click(within(length).getByRole("radio", { name: "Other length, 4 to 24 weeks" }));
    const stepper = screen.getByRole("group", { name: "Plan length in weeks, 4 to 24" });
    expect(stepper).toHaveTextContent("10 weeks");
    await user.click(within(stepper).getByRole("button", { name: "One week more" }));
    expect(stepper).toHaveTextContent("11 weeks");
    await user.click(screen.getByRole("button", { name: /^Raise FTP/u }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "goal",
      value: { kind: "focus", focus: "raise-ftp", weeks: 11 },
    });
  });

  it("takes another event by name and date", async () => {
    const user = show(planCreationCard("goal", { candidates: [] }));
    await user.click(screen.getByRole("radio", { name: /Another event/u }));
    const use = screen.getByRole("button", { name: "Use this event" });
    expect(use).toBeDisabled();
    await user.type(screen.getByLabelText("Event name"), "  Hill Climb ");
    await user.type(screen.getByLabelText("Event date"), "1999-03-14");
    await user.click(use);
    expect(actions.setPlanCreation).toHaveBeenCalledWith({
      key: "goal",
      value: { kind: "event-manual", name: "Hill Climb", date: "1999-03-14" },
    });
  });
});

describe("plan creation usual week step", () => {
  it("accepts the week filled in from history as it is", async () => {
    const user = show(planCreationCard("week"));
    expect(
      screen.getByRole("img", { name: /Hours ridden in each of the last 6 weeks/u }),
    ).toBeVisible();
    expect(
      screen.getByText("Filled in from the hours you rode each week on intervals.icu."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    expect(actions.setPlanCreation).toHaveBeenCalledWith({ key: "week", value: HISTORY_WEEK });
  });

  it("names a longest ride under an hour in minutes", () => {
    const model = planCreationCard("week");
    const history = { ...model.week.history!, longestRideSeconds: 2_700 };
    show({ ...model, week: { ...model.week, history } });
    expect(screen.getByText("Your longest ride in those weeks was 45 min.")).toBeVisible();
  });

  it("marks a changed week as the athlete's and hides ride days when they change", async () => {
    const user = show(planCreationCard("week"));
    const hours = screen.getByRole("group", { name: "Hours a week" });
    await user.click(within(hours).getByRole("button", { name: "More" }));
    expect(hours).toHaveTextContent("7 h 30");
    await user.click(
      screen.getByRole("checkbox", { name: "My ride days change from week to week" }),
    );
    expect(screen.queryByRole("group", { name: "Ride days" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    expect(actions.setPlanCreation).toHaveBeenCalledWith({
      key: "week",
      value: {
        mode: "flexible",
        weeklyHoursLimit: 7.5,
        longestWorkoutHours: 3,
        baseline: "regular",
        source: { kind: "athlete" },
      },
    });
  });

  it("says no training data is connected when intervals.icu is not connected", () => {
    const empty = planCreationCard("week");
    show({
      ...empty,
      week: { ...empty.week, prefill: null, history: null, evidence: null },
      ftp: { kind: "none", reason: "not-connected" },
      calendarWindow: null,
    });
    expect(
      screen.getByText("Pick a starting week; no training data is connected yet."),
      "a not-connected athlete is not told intervals.icu has no rides",
    ).toBeVisible();
    expect(screen.queryByText(/intervals\.icu has no rides/u)).toBeNull();
  });

  it("offers starting weeks when intervals.icu has no recent rides", async () => {
    const empty = planCreationCard("week");
    const user = show({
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
    expect(actions.setPlanCreation).toHaveBeenCalledWith({
      key: "week",
      value: expect.objectContaining({
        mode: "fixed",
        baseline: "regular",
        source: { kind: "preset", preset: expect.any(String) },
      }),
    });
  });

  it("orders the ride days from the athlete's first day of the week", async () => {
    const auth = Object.getOwnPropertyDescriptor(window, "enduragentAuth");
    Object.defineProperty(window, "enduragentAuth", {
      configurable: true,
      value: {
        ...window.enduragentAuth,
        platform: { ...rendererPlatformProjection(), firstDayOfWeek: 7 },
      },
    });
    try {
      const empty = planCreationCard("week");
      const user = show({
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
    } finally {
      if (auth === undefined) Reflect.deleteProperty(window, "enduragentAuth");
      else Object.defineProperty(window, "enduragentAuth", auth);
    }
  });

  it("asks for ride days in a fixed week of your own, and not in a flexible one", async () => {
    const empty = planCreationCard("week");
    const user = show({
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
    expect(actions.setPlanCreation).toHaveBeenCalledWith({
      key: "week",
      value: {
        mode: "flexible",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        baseline: "occasional",
        source: { kind: "athlete" },
      },
    });
  });

  it("goes back to change the goal from the answered row", async () => {
    const user = show(planCreationCard("week"));
    await user.click(screen.getByRole("button", { name: "Change goal" }));
    expect(actions.editPlanCreationStep).toHaveBeenCalledWith("goal");
  });
});

describe("plan creation limits step", () => {
  it("turns typed limits into removable chips and keeps the words it could not use", async () => {
    const model = planCreationCard("limits");
    const user = show(model, {
      planCreationLimits: editor({
        rules: [TIME_OFF, HARD_SATURDAY],
        unmatched: ["only gravel"],
        preview: { kind: "draft", draft: planCreationCard("draft").draft! },
      }),
    });
    const list = screen.getByRole("list", { name: "Limits in this Plan" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByText("Only these limits are kept, never the words you typed."),
    ).toBeVisible();
    expect(screen.getByText("Not used: only gravel")).toBeVisible();
    expect(screen.getByText("2 limits added.")).toBeVisible();
    expect(screen.getByRole("article", { name: "Draft Plan, updated" })).toHaveTextContent(
      "Updated for your 2 limits",
    );

    await user.click(within(list).getAllByRole("button", { name: /^Remove / })[0]!);
    expect(actions.removePlanCreationLimit).toHaveBeenCalledWith(0);

    const field = screen.getByLabelText("Limits to plan around");
    await user.type(field, "Sore knee until 20 Dec{Enter}");
    expect(actions.readPlanCreationLimits).toHaveBeenCalledWith("Sore knee until 20 Dec");

    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(actions.confirmPlanCreationLimits).toHaveBeenCalledOnce();
  });

  it("offers Skip with no limits and seeds the field from a quick chip", async () => {
    const user = show(planCreationCard("limits"), { planCreationLimits: editor() });
    expect(screen.queryByRole("list", { name: "Limits in this Plan" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "+ Days away" }));
    const field = screen.getByLabelText("Limits to plan around");
    expect(field).toHaveValue("Away from ");
    expect(field).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(actions.confirmPlanCreationLimits).toHaveBeenCalledOnce();
  });

  it("names a limit under an hour in minutes in its chip", () => {
    const rules: PlanCreationLimitRule[] = [
      { kind: "max-duration", minutes: 45 },
      { kind: "weekday-duration", day: 3, minutes: 45 },
      { kind: "max-duration", minutes: 90 },
    ];
    show(planCreationCard("limits"), { planCreationLimits: editor({ rules }) });
    const list = screen.getByRole("list", { name: "Limits in this Plan" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((chip) => chip.textContent),
    ).toEqual(["Rides up to 45 min", "Up to 45 min every Wed", "Rides up to 1 h 30"]);
  });

  it("says when typed limits could not be read", () => {
    show(planCreationCard("limits"), { planCreationLimits: editor({ readFailed: true }) });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Those limits could not be read. Try again in other words.",
    );
  });

  it("returns to the goal or week from their answered rows", async () => {
    const user = show(planCreationCard("limits"), { planCreationLimits: editor() });
    await user.click(screen.getByRole("button", { name: "Change week" }));
    await user.click(screen.getByRole("button", { name: "Change goal" }));
    expect(vi.mocked(actions.editPlanCreationStep).mock.calls).toEqual([["week"], ["goal"]]);
  });

  const NO_AI = { ...READY_ONBOARDING, readiness: { provider: false, trainingData: false } };
  const WAITING: Partial<ChatSurfaceState> = {
    queued: [{ id: "queued-1", text: "Hi", command: false, restored: false }],
    queueHold: { kind: "no-ai" },
  };
  it.each([
    { state: "no AI, nothing waiting (Setup row chooses)", onboarding: NO_AI, shown: true },
    {
      state: "no AI, a message waiting (the reply chooses)",
      onboarding: NO_AI,
      chat: WAITING,
      shown: true,
    },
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
      state: "a message waiting while an OpenRouter sign-in runs (the reply shows the sign-in, not choices)",
      onboarding: {
        ...NO_AI,
        openRouter: {
          ...NO_AI.openRouter,
          signIn: { phase: "waiting-for-browser" as const, operationId: "op-1" },
        },
      },
      chat: WAITING,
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
    {
      state: "an AI saved whose key needs repair",
      onboarding: READY_ONBOARDING,
      repair: true,
      shown: false,
    },
  ])("says to choose an AI below only when there is one to choose: $state", (row) => {
    const settings = useEnduragentStore.getState().settings;
    useEnduragentStore.setState({
      onboarding: row.onboarding,
      ...(row.repair === true
        ? {
            settings: {
              ...settings,
              credentials: { status: "closed" as const, repairCredential: "openrouter" as const },
            },
          }
        : {}),
    });
    try {
      show(planCreationCard("limits"), { planCreationLimits: editor(), ...row.chat });
      const limits = card().querySelector<HTMLElement>('[data-parity="step.limits"]');
      if (limits === null) throw new TypeError("limits step missing");
      const line = within(limits).queryByText(
        "Choose an AI below to turn typed limits into chips, or skip this step.",
      );
      expect(line !== null, "the line shows").toBe(row.shown);
      expect(limits.querySelector('[data-parity="limits.needs-ai"]') !== null).toBe(row.shown);
      expect(within(limits).queryByRole("button", { name: "Choose AI" })).toBeNull();
      expect(within(limits).getByRole("button", { name: "Skip" })).toBeEnabled();
    } finally {
      useEnduragentStore.setState({ settings });
    }
  });
});

describe("plan creation Draft", () => {
  it("shows the live Draft with its answers, quick changes and activation", async () => {
    const model = planCreationCard("draft", { limits: { rules: [HARD_SATURDAY] } });
    const user = show(model);
    const header = document.querySelector("[data-page-header]");
    expect(header).toHaveTextContent("Draft ready. No Plan is active.");
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(within(draft).getByText("Not active yet")).toBeVisible();
    expect(within(draft).getByRole("group", { name: "Edit the Draft" })).toBeVisible();

    const answers = screen.getByRole("article", { name: "Your answers" });
    const changes = within(answers).getAllByRole("button", { name: "Change" });
    expect(changes).toHaveLength(3);
    for (const button of changes) await user.click(button);
    expect(vi.mocked(actions.editPlanCreationStep).mock.calls).toEqual([
      ["goal"],
      ["week"],
      ["limits"],
    ]);

    await user.click(within(draft).getByRole("button", { name: "One less hard day" }));
    await user.click(within(draft).getByRole("button", { name: "Start a week later" }));
    expect(vi.mocked(actions.quickChangePlanCreation).mock.calls).toEqual([
      ["one-less-hard-day"],
      ["start-a-week-later"],
    ]);

    await user.click(within(draft).getByRole("button", { name: "Activate Plan" }));
    expect(actions.openPlanCreationActivate).toHaveBeenCalledOnce();
    await user.click(within(draft).getByRole("button", { name: "Discard" }));
    expect(actions.openPlanCreationDiscard).toHaveBeenCalledOnce();
    expect(composer()).toBeEnabled();
  });

  it("says Calendar updates wait for intervals.icu when it is not connected", () => {
    show(planCreationCard("draft", { calendarWindow: null }));
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(
      draft,
      "the Draft footer makes the same promise as the Activate dialog",
    ).toHaveTextContent("Calendar updates wait until intervals.icu is connected.");
    expect(draft).not.toHaveTextContent("go to intervals.icu after you approve them");
  });

  it("keeps the approve footer when intervals.icu is connected", () => {
    show(planCreationCard("draft", { calendarWindow: CONNECTED_WINDOW }));
    const draft = screen.getByRole("article", { name: "3 weeks to Valley Gran Fondo" });
    expect(draft).toHaveTextContent("Weeks 1 and 2 go to intervals.icu after you approve them.");
    expect(draft).not.toHaveTextContent("Calendar updates wait");
  });

  it("names a limit under an hour in minutes in its answers", () => {
    const rules: PlanCreationLimitRule[] = [
      { kind: "weekday-duration", day: 3, minutes: 45 },
      { kind: "max-duration", minutes: 90, end: "1998-12-20" },
    ];
    show(planCreationCard("draft", { limits: { rules } }));
    expect(screen.getByRole("article", { name: "Your answers" })).toHaveTextContent(
      "Up to 45 min every Wed and Rides up to 1 h 30 until Sun 20 Dec",
    );
  });

  it("offers Add for limits when none were given", async () => {
    const user = show(planCreationCard("draft"));
    const answers = screen.getByRole("article", { name: "Your answers" });
    expect(answers).toHaveTextContent("LimitsNone");
    await user.click(within(answers).getByRole("button", { name: "Add" }));
    expect(actions.editPlanCreationStep).toHaveBeenCalledWith("limits");
  });

  it("says once that the Draft changed before activation", () => {
    show(planCreationCard("draft"), { planCreationDraftChanged: true });
    const changed = screen.getByText(
      "This Draft changed since you last saw it, for example after a sync. Check it, then activate again.",
    );
    expect(changed).toHaveAttribute("role", "status");
    expect(changed.closest("article")).toHaveAccessibleName("3 weeks to Valley Gran Fondo");
  });

  it("explains a Draft with no workouts and offers no activation", () => {
    show(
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

  it.each([
    [
      "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
      "chat.planCreation.feedback.workoutsUnavailable",
    ],
    [
      "Choose an event date on or after the Plan start.",
      "chat.planCreation.feedback.eventBeforeStart",
    ],
  ] as const)(
    "shows the builder's no-workouts reason %j in the athlete's language",
    async (explanation, key) => {
      const model = planCreationCard("draft", {
        draft: null,
        draftProblem: { reason: "no-workouts", explanation },
        quickChanges: [],
      });
      setChat({
        planCreation: model,
        planCreationLoaded: true,
        timeline: [{ kind: "plan-creation", model }],
      });
      const german = await createPhrasebook({ tag: "de", locale: "de-DE" });
      renderPlain(
        <LanguageProvider tag="de" locale="de-DE" phrasebook={german}>
          <ChatView />
        </LanguageProvider>,
      );
      const reason = german.say(key);
      expect(reason).not.toBe(explanation);
      expect(screen.getByText(reason)).toBeVisible();
      expect(screen.queryByText(explanation)).toBeNull();
    },
  );

  it("returns to the Draft from a reopened step", async () => {
    const user = show(planCreationCard("draft"), { planCreationEditing: "week" });
    expect(screen.getByRole("heading", { name: /Your usual week/u })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back to Draft" }));
    expect(actions.editPlanCreationStep).toHaveBeenCalledWith(null);
  });
});

describe("plan creation Draft chips", () => {
  async function openChip(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
    const chips = screen.getByRole("group", { name: "Edit the Draft" });
    await user.click(within(chips).getByRole("button", { name }));
    return screen.findByRole("dialog");
  }

  it("changes the weekly hours and undoes back to the week from history", async () => {
    const user = show(planCreationCard("draft"));
    const popover = await openChip(user, /^Up to 7 h a week/u);
    expect(popover).toHaveTextContent("Your three fullest weeks on intervals.icu averaged 7 h.");
    const undo = within(popover).getByRole("button", { name: "Back to 7 h" });
    expect(undo).toBeDisabled();
    await user.click(within(popover).getByRole("button", { name: "More" }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "week",
      value: { ...HISTORY_WEEK, weeklyHoursLimit: 7.5, source: { kind: "athlete" } },
    });
    expect(undo).toBeEnabled();
    await user.click(undo);
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({ key: "week", value: HISTORY_WEEK });
  });

  it("toggles ride days and the longest ride, each with its own Undo", async () => {
    const user = show(planCreationCard("draft"));
    let popover = await openChip(user, /Tue/u);
    await user.click(within(popover).getByRole("button", { name: /Monday/u }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "week",
      value: { ...HISTORY_WEEK, usableWeekdays: [1, 2, 4, 6, 7], source: { kind: "athlete" } },
    });
    await user.click(within(popover).getByRole("button", { name: "Back to your ride days" }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({ key: "week", value: HISTORY_WEEK });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    popover = await openChip(user, /^Longest 3 h/u);
    await user.click(within(popover).getByRole("button", { name: "Shorter" }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "week",
      value: { ...HISTORY_WEEK, longestWorkoutHours: 2.5, source: { kind: "athlete" } },
    });
    await user.click(within(popover).getByRole("button", { name: "Back to 3 h" }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({ key: "week", value: HISTORY_WEEK });
  });

  it("types an FTP, rejects watts out of range, and undoes to the intervals.icu FTP", async () => {
    const user = show(planCreationCard("draft"));
    const popover = await openChip(user, /^FTP 248 W/u);
    await user.click(within(popover).getByRole("radio", { name: /Type a number/u }));
    const watts = within(popover).getByRole("textbox", { name: "FTP in watts" });
    await user.type(watts, "20{Enter}");
    expect(within(popover).getByRole("alert")).toHaveTextContent(
      "Enter whole watts from 50 to 600.",
    );
    expect(actions.setPlanCreation).not.toHaveBeenCalled();
    await user.clear(watts);
    await user.type(watts, "260{Enter}");
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "overrides",
      value: { ftp: { kind: "typed", watts: 260 } },
    });
    await user.click(within(popover).getByRole("radio", { name: /Test first/u }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "overrides",
      value: { ftp: { kind: "test-first" } },
    });
  });

  it("removes only the FTP override on Undo", async () => {
    const user = show(
      planCreationCard("draft", {
        overrides: { start: "1998-12-14", ftp: { kind: "by-feel" } },
      }),
    );
    const popover = await openChip(user, /^FTP by feel/u);
    await user.click(within(popover).getByRole("button", { name: "Back to 248 W" }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "overrides",
      value: { start: "1998-12-14" },
    });
  });

  it("starts the month and its words on the athlete's first day of the week", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(1998, 11, 1, 12));
    const auth = Object.getOwnPropertyDescriptor(window, "enduragentAuth");
    Object.defineProperty(window, "enduragentAuth", {
      configurable: true,
      value: {
        ...window.enduragentAuth,
        platform: { ...rendererPlatformProjection(), firstDayOfWeek: 7 },
      },
    });
    try {
      const user = show(planCreationCard("draft"));
      const popover = await openChip(user, /^Starts /u);
      expect(popover).toHaveTextContent("The first day of your next week.");
      expect(popover).not.toHaveTextContent("The next Monday");
      const month = within(popover).getByRole("group", { name: "December 1998" });
      const cells = Array.from(month.children);
      expect(cells.slice(0, 2).map((cell) => cell.textContent)).toEqual(["S", "M"]);
      expect(cells.slice(7).findIndex((cell) => cell.textContent === "1")).toBe(2);
    } finally {
      if (auth === undefined) Reflect.deleteProperty(window, "enduragentAuth");
      else Object.defineProperty(window, "enduragentAuth", auth);
    }
  });

  it("moves the start to another day before the event and back to the default", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(1998, 11, 1, 12));
    const user = show(planCreationCard("draft", { overrides: { start: "1998-12-08" } }));
    const popover = await openChip(user, /^Starts /u);
    const month = within(popover).getByRole("group", { name: "December 1998" });
    const days = within(month).getAllByRole("button");
    const day = (date: number) => days.find((button) => button.textContent === String(date))!;
    expect(day(1)).toBeEnabled();
    expect(day(26)).toBeEnabled();
    expect(day(27)).toBeDisabled();
    expect(day(8)).toHaveAttribute("aria-pressed", "true");
    await user.click(day(14));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({
      key: "overrides",
      value: { start: "1998-12-14" },
    });
    await user.click(within(popover).getByRole("button", { name: /^Back to /u }));
    expect(actions.setPlanCreation).toHaveBeenLastCalledWith({ key: "overrides", value: {} });
  });
});

describe("plan creation activation and discard", () => {
  it.each([false, true])(
    "confirms activation with the active Plan copy and restores focus on Escape (active: %s)",
    async (hasActivePlan) => {
      useEnduragentStore.setState({
        planLibrary: {
          status: "ready",
          value: library(hasActivePlan ? "Steady autumn" : null),
        },
      });
      actions.openPlanCreationActivate = vi.fn(() =>
        setChat({
          planCreationActivateConfirmationOpen: true,
          planCreationActivePlanKnowledge: hasActivePlan
            ? { kind: "active", name: "Steady autumn" }
            : { kind: "none" },
        }),
      );
      actions.cancelPlanCreationActivate = vi.fn(() =>
        setChat({
          planCreationActivateConfirmationOpen: false,
          planCreationFocusRequest: { target: "activate", revision: 1 },
        }),
      );
      const user = show(planCreationCard("draft"));
      const trigger = screen.getByRole("button", { name: "Activate Plan" });
      await user.click(trigger);
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAccessibleName(hasActivePlan ? "Close and activate?" : "Activate Plan?");
      expect(
        screen.getByText(
          hasActivePlan
            ? "Steady autumn closes and the new Plan starts now; today’s workout stays."
            : "The new Plan activates now.",
        ),
      ).toBeVisible();
      const cancel = within(dialog).getByRole("button", { name: "Cancel" });
      await waitFor(() => expect(cancel).toHaveFocus());
      await user.keyboard("{Escape}");
      expect(actions.cancelPlanCreationActivate).toHaveBeenCalledOnce();
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(actions.confirmPlanCreationActivate).not.toHaveBeenCalled();
    },
  );

  it("confirms discarding in a modal and restores the header control on Escape", async () => {
    actions.openPlanCreationDiscard = vi.fn(() =>
      setChat({ planCreationDiscardConfirmationOpen: true }),
    );
    actions.cancelPlanCreationDiscard = vi.fn(() =>
      setChat({
        planCreationDiscardConfirmationOpen: false,
        planCreationFocusRequest: { target: "discard", revision: 1 },
      }),
    );
    const user = show(planCreationCard("week"));
    const header = document.querySelector("[data-page-header]") as HTMLElement;
    const discard = within(header).getByRole("button", { name: "Discard" });
    await user.click(discard);
    expect(screen.getByRole("heading", { name: "Discard this Plan creation?" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Keep creating" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(actions.cancelPlanCreationDiscard).toHaveBeenCalledOnce();
    await waitFor(() => expect(discard).toHaveFocus());
    expect(actions.confirmPlanCreationDiscard).not.toHaveBeenCalled();
  });
});
