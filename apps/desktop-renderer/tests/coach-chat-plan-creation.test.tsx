import type {
  ChatPlan,
  ChatState,
  PlanCreationActivateRpcParams,
  PlanCreationCardModel,
} from "@enduragent/coach-contract";
import { CoachRpcRemoteError } from "@enduragent/coach-client";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { Composer } from "../src/ui/coach-chat/Composer";
import { FlowCard } from "../src/ui/coach-chat/plan-creation/FlowCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized, renderWithCatalog } from "./language-harness";
import { planCreationCard } from "./plan-creation-fixtures";

type Card = PlanCreationCardModel;

const ACTIVE: NonNullable<ChatPlan["active"]> = {
  planId: "00000000000000000000000003",
  version: 2,
  name: "Steady autumn",
  start: "1998-07-06",
  end: "1998-10-04",
  weeks: 12,
  status: "active",
  closeReason: null,
  closedAt: null,
  activatedAt: "1998-07-06",
  todayChoice: null,
  creationId: null,
  calendar: { status: "pending", window: null, currentThrough: null, error: null },
};

function plan(creation: Card | null, active: ChatPlan["active"] = null): ChatPlan {
  return {
    calendarConnected: true,
    changesPaused: null,
    creation,
    active,
    pending: [],
    decided: [],
  };
}

let chat: ReturnType<typeof startChatOnScreen>;
let seq = 0;
let answers: Record<string, (params: never) => unknown>;
const sent = (method: string) =>
  chat.coach.calls.filter((call) => call.method === method).map(({ params }) => params);

beforeEach(() => {
  chat = startChatOnScreen();
  seq = 0;
  answers = {};
  chat.coach.answer = (method, params) => {
    const answer = answers[method];
    if (answer === undefined) throw new Error(`no answer for ${method}`);
    return answer(params as never);
  };
});
afterEach(() => {
  cleanup();
  chat.close();
});

async function showCard(creation: Card | null, values: Partial<ChatState> = {}) {
  seq = 0;
  await act(() => chat.show(chatState({ plan: plan(creation), ...values })));
}

async function feed(creation: Card | null, active: ChatPlan["active"] = null) {
  await act(async () => {
    const state = useEnduragentStore.getState().coachChat.state;
    if (state === null) throw new Error("the Chat is not open");
    seq += 1;
    chat.send({
      kind: "change",
      epoch: "a",
      seq,
      change: { kind: "plan", plan: plan(creation, active), planPlaces: [] },
    });
  });
}

async function open(creation: Card, values: Partial<ChatState> = {}) {
  renderLocalized(<FlowCard />);
  await showCard(creation, values);
  return userEvent.setup();
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const stepCard = (step: string) =>
  document.querySelector<HTMLElement>(`[data-parity="step.${step}"]`) ?? null;
const discards = () => screen.queryAllByRole("button", { name: "Discard" });

describe("Plan creation in the new Chat", () => {
  it("the text box hint is translated while the Draft is open", async () => {
    const hint = "Chiedi al coach di cambiare questa bozza";
    await renderWithCatalog(<Composer onNewest={() => undefined} />, {
      coachChat: { composer: { draftPlaceholder: hint } },
    });
    await showCard(planCreationCard("draft"));
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe(hint);
    await showCard(planCreationCard("week"));
    expect(screen.getByRole("textbox").getAttribute("placeholder")).not.toBe(hint);
  });

  it("the three steps and the Draft match the ADR-0094 content", async () => {
    await open(planCreationCard("goal"));
    const goal = stepCard("goal");
    expect(goal).not.toBeNull();
    const inGoal = within(goal as HTMLElement);
    expect(inGoal.getByRole("heading", { name: /What are you training for\?/u })).toBeTruthy();
    expect(inGoal.getByText("On your intervals.icu calendar")).toBeTruthy();
    expect(inGoal.getByRole("radio", { name: /Valley Gran Fondo/u })).toBeTruthy();
    for (const focus of ["Raise FTP", "Endurance", "Climbing", "General fitness"])
      expect(inGoal.getByRole("button", { name: new RegExp(`^${focus}`, "u") })).toBeTruthy();
    expect(discards()).toHaveLength(1);

    await showCard(planCreationCard("week"));
    const week = within(stepCard("week") as HTMLElement);
    expect(week.getByRole("heading", { name: /Your usual week/u })).toBeTruthy();
    expect(
      week.getByText("Filled in from the hours you rode each week on intervals.icu."),
    ).toBeTruthy();
    expect(week.getByText("Your three fullest weeks averaged 7 h.")).toBeTruthy();
    expect(week.getByRole("button", { name: "Change goal" })).toBeTruthy();
    expect(week.getByRole("button", { name: "Looks right" })).toBeTruthy();
    expect(discards()).toHaveLength(1);

    await showCard(planCreationCard("limits"));
    const limits = within(stepCard("limits") as HTMLElement);
    expect(limits.getByRole("heading", { name: /Anything to plan around\?/u })).toBeTruthy();
    expect(limits.getByText("Optional")).toBeTruthy();
    expect(limits.getByRole("button", { name: "Change week" })).toBeTruthy();
    expect(limits.getByRole("button", { name: "+ No hard efforts" })).toBeTruthy();
    expect(limits.getByRole("button", { name: "Skip" })).toBeTruthy();
    expect(discards()).toHaveLength(1);

    await showCard(planCreationCard("draft"));
    const draft = document.querySelector<HTMLElement>('[data-parity="draft.card"]');
    expect(draft).not.toBeNull();
    const inDraft = within(draft as HTMLElement);
    expect(inDraft.getByRole("heading", { name: "3 weeks to Valley Gran Fondo" })).toBeTruthy();
    expect(inDraft.getByText("Not active yet")).toBeTruthy();
    expect(inDraft.getByRole("group", { name: "Edit the Draft" })).toBeTruthy();
    expect(inDraft.getByRole("button", { name: "One less hard day" })).toBeTruthy();
    expect(inDraft.getByRole("button", { name: "Activate Plan" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Your answers" })).toBeTruthy();
    expect(discards()).toHaveLength(1);
    expect(within(draft as HTMLElement).getAllByRole("button", { name: "Discard" })).toHaveLength(
      1,
    );
  });

  it("a limit under an hour shows in minutes", async () => {
    const week = planCreationCard("week").week;
    const history = week.history;
    if (history === null) throw new Error("the fixture has a history");
    await open({
      ...planCreationCard("week"),
      week: { ...week, history: { ...history, longestRideSeconds: 2_700 } },
    });
    expect(screen.getByText("Your longest ride in those weeks was 45 min.")).toBeTruthy();

    const rules = [
      { kind: "max-duration", minutes: 45 },
      { kind: "weekday-duration", day: 3, minutes: 45 },
      { kind: "max-duration", minutes: 90 },
    ] as const;
    answers["plan_creation.preview"] = () => ({
      status: "no-workouts",
      explanation: "Nothing fits.",
    });
    answers["plan_creation.read_limits"] = () => ({ status: "read", rules, unmatched: [] });
    await showCard(planCreationCard("limits"));
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "Limits to plan around" }), "Short rides");
    await user.click(screen.getByRole("button", { name: "Add" }));
    const list = await screen.findByRole("list", { name: "Limits in this Plan" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((chip) => chip.textContent),
    ).toEqual(["Rides up to 45 min", "Up to 45 min every Wed", "Rides up to 1 h 30"]);

    await showCard(planCreationCard("draft", { limits: { rules: [rules[0]] } }));
    expect(document.querySelector('[data-parity="draft.answer.limits"]')?.textContent).toContain(
      "Rides up to 45 min",
    );
  });

  it("sends one answer at a time, against the version on the screen", async () => {
    const goal = planCreationCard("goal");
    const first = deferred<unknown>();
    answers["plan_creation.set"] = () => first.promise;
    const user = await open(goal);
    await user.click(screen.getByRole("button", { name: /^General fitness/u }));
    await waitFor(() => expect(sent("plan_creation.set")).toHaveLength(1));
    expect(sent("plan_creation.set")[0]).toMatchObject({
      creationId: goal.creationId,
      expectedVersion: 3,
      key: "goal",
    });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Climbing/u }).disabled).toBe(
      true,
    );
    const week = { ...planCreationCard("week"), version: 4 };
    await act(async () => first.resolve({ status: "set", planCreation: week }));
    expect(stepCard("week")).toBeNull();
    await feed(week);
    expect(stepCard("week")).not.toBeNull();
    answers["plan_creation.set"] = () => new Promise(() => undefined);
    await user.click(screen.getByRole("button", { name: "Looks right" }));
    await waitFor(() => expect(sent("plan_creation.set")).toHaveLength(2));
    expect(sent("plan_creation.set")[1]).toMatchObject({ expectedVersion: 4, key: "week" });
  });
  it("an answer that the feed cannot show leaves Plan creation usable, with the failure", async () => {
    answers["plan_creation.set"] = () => ({
      status: "set",
      planCreation: { ...planCreationCard("week"), version: 4 },
    });
    const user = await open(planCreationCard("goal"));
    await user.click(screen.getByRole("button", { name: /^General fitness/u }));
    await waitFor(() => expect(sent("plan_creation.set")).toHaveLength(1));
    await act(async () => {
      seq += 1;
      chat.send({ kind: "change", epoch: "a", seq, change: { kind: "unread", unread: ["plan"] } });
    });
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("That didn’t work. Please try again."),
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discard" }).disabled).toBe(false);
  });
});

describe("the six Plan creation timing cases (#1445)", () => {
  it("PCR-1: the Activate dialog closes when the creation goes, and never opens for a Draft with no workouts", async () => {
    const user = await open(planCreationCard("draft"));
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    expect(screen.getByRole("dialog", { name: "Activate Plan?" })).toBeTruthy();
    await feed(null);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const empty = planCreationCard("draft");
    const draft = empty.draft;
    if (draft === null) throw new Error("the fixture has a Draft");
    await feed({
      ...empty,
      draft: { ...draft, weeks: draft.weeks.map((week) => ({ ...week, workouts: [] })) },
    });
    const activate = screen.getByRole<HTMLButtonElement>("button", { name: "Activate Plan" });
    expect(activate.disabled).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("PCR-2: typed limits that return after another card replaced the editor are dropped", async () => {
    const read = deferred<unknown>();
    answers["plan_creation.read_limits"] = () => read.promise;
    answers["plan_creation.preview"] = () => ({
      status: "no-workouts",
      explanation: "Nothing fits.",
    });
    const user = await open(planCreationCard("limits"));
    await user.type(
      screen.getByRole("textbox", { name: "Limits to plan around" }),
      "No hard efforts",
    );
    await user.click(screen.getByRole("button", { name: "Add" }));
    await feed({ ...planCreationCard("limits"), creationId: "01J0000000000000000000000Z" });
    await act(async () =>
      read.resolve({ status: "read", rules: [{ kind: "no-hard-training" }], unmatched: [] }),
    );
    expect(screen.queryByRole("list", { name: "Limits in this Plan" })).toBeNull();
  });

  it("PCR-3: nothing more is sent after the coach refuses an answer, and the failure shows", async () => {
    const first = deferred<unknown>();
    answers["plan_creation.set"] = () => first.promise;
    const user = await open(planCreationCard("goal"));
    await user.click(screen.getByRole("button", { name: /^General fitness/u }));
    await user.click(screen.getByRole("button", { name: /^Climbing/u }));
    await act(async () =>
      first.resolve({
        status: "rejected",
        reason: "stale-version",
        planCreation: planCreationCard("goal"),
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("That didn’t work. Please try again."),
    );
    expect(sent("plan_creation.set")).toHaveLength(1);
  });

  it("PCR-4: a discarded creation sends nothing that waited, and a new start asks again", async () => {
    answers["plan_creation.discard"] = () => ({ status: "discarded" });
    answers["plan_creation.start"] = () => ({
      status: "started",
      outcome: "created",
      planCreation: planCreationCard("goal"),
    });
    const user = await open(planCreationCard("week"));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await user.click(screen.getByRole("button", { name: "Discard creation" }));
    await feed(null);
    expect(await screen.findByText("Plan creation discarded")).toBeTruthy();
    act(() => useEnduragentStore.getState().coachChatActions?.startPlanCreation());
    act(() => useEnduragentStore.getState().coachChatActions?.startPlanCreation());
    await waitFor(() => expect(sent("plan_creation.start")).toHaveLength(2));
    const [one, two] = sent("plan_creation.start") as { commandId: string }[];
    expect(one?.commandId).not.toBe(two?.commandId);
    expect(sent("plan_creation.set")).toHaveLength(0);
  });

  it("PCR-5: a message sent while an answer saves goes to the Coach at once", async () => {
    answers["plan_creation.set"] = () => new Promise(() => undefined);
    renderLocalized(<Composer onNewest={() => undefined} />);
    const user = await open(planCreationCard("goal"));
    await user.click(screen.getByRole("button", { name: /^General fitness/u }));
    const box = screen.getByRole("textbox", { name: "Message your coach" });
    await user.type(box, "Can I ride on Sundays?{Enter}");
    await waitFor(() =>
      expect(chat.coach.actions).toMatchObject([{ kind: "send", text: "Can I ride on Sundays?" }]),
    );
  });

  it("PCR-6: no step opens and Discard does not open while an answer saves or limits are read", async () => {
    answers["plan_creation.set"] = () => new Promise(() => undefined);
    answers["plan_creation.read_limits"] = () => new Promise(() => undefined);
    answers["plan_creation.preview"] = () => ({
      status: "no-workouts",
      explanation: "Nothing fits.",
    });
    const user = await open(planCreationCard("limits"));
    await user.type(screen.getByRole("textbox", { name: "Limits to plan around" }), "Sore knee");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Change goal" }).disabled).toBe(
      true,
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discard" }).disabled).toBe(true);

    cleanup();
    const again = await open(planCreationCard("week"));
    await again.click(screen.getByRole("button", { name: "Looks right" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Change goal" }).disabled).toBe(
      true,
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discard" }).disabled).toBe(true);
    expect(stepCard("goal")).toBeNull();
  });
});

describe("activating the Draft on the screen", () => {
  it("says how rides are picked when a Plan with changing ride days replaces another", async () => {
    const card = planCreationCard("draft");
    if (card.draft === null) throw new TypeError("the fixture has no Draft");
    const flexible: Card = {
      ...card,
      draft: { ...card.draft, mode: "flexible" },
      calendarWindow: { startDate: "1998-12-07", endDate: "1998-12-13" },
    };
    renderLocalized(<FlowCard />);
    await act(() => chat.show(chatState({ plan: plan(flexible, ACTIVE) })));
    await userEvent.setup().click(screen.getByRole("button", { name: "Activate Plan" }));
    const dialog = screen.getByRole("dialog", { name: "Close and activate?" });
    expect(dialog).toHaveTextContent(
      "Nothing changes on intervals.icu until you approve the calendar changes on the next screen.",
    );
    expect(dialog).toHaveTextContent("You pick your rides day by day in Chat.");
  });

  it("activates the version and Draft that the athlete saw, with the active Plan from the Chat state", async () => {
    answers["plan_creation.activate"] = () => ({
      status: "activated",
      creationId: "01J00000000000000000000000",
      planId: "01J0000000000000000000000P",
      closedPlanId: null,
      activatedAt: "1998-12-07",
    });
    const card = planCreationCard("draft");
    renderLocalized(<FlowCard />);
    await act(() => chat.show(chatState({ plan: plan(card, ACTIVE) })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    const dialog = screen.getByRole("dialog", { name: "Close and activate?" });
    expect(
      within(dialog).getByText(
        "Steady autumn closes and the new Plan starts now; today’s workout stays.",
      ),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Activate new Plan" }));
    await waitFor(() => expect(sent("plan_creation.activate")).toHaveLength(1));
    const params = sent("plan_creation.activate")[0] as PlanCreationActivateRpcParams;
    expect(params).toMatchObject({
      creationId: card.creationId,
      expectedVersion: card.version,
      outputFingerprint: card.draft?.outputFingerprint,
      incumbent: { planId: ACTIVE.planId, version: ACTIVE.version },
    });
    expect(sent("plan.list")).toHaveLength(0);
  });

  it("shows the changed line when the Draft changed before activation, and the plan read failure when activation is refused", async () => {
    const card = planCreationCard("draft");
    answers["plan_creation.activate"] = () => ({
      status: "draft-changed",
      planCreation: { ...card, version: 4 },
    });
    const user = await open(card);
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Activate Plan" }),
    );
    expect(await screen.findByText(/This Draft changed since you last saw it/u)).toBeTruthy();

    answers["plan_creation.activate"] = () => {
      throw new CoachRpcRemoteError(-32000, "refused", { code: "version-conflict" });
    };
    await feed({ ...card, version: 4 });
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Activate Plan" }),
    );
    expect(
      await screen.findByText("Your current Plan changed. Press Activate Plan again."),
    ).toBeTruthy();
    vi.restoreAllMocks();
  });
});

describe("the FTP chip of the Draft", () => {
  it("Test first right after a typed FTP saves Test first", async () => {
    const card = planCreationCard("draft");
    answers["plan_creation.set"] = () => ({ status: "set", planCreation: card });
    const user = await open(card);
    const chips = screen.getByRole("group", { name: "Edit the Draft" });
    await user.click(within(chips).getByRole("button", { name: /^FTP 248 W/u }));
    const popover = await screen.findByRole("dialog");
    await user.click(within(popover).getByRole("radio", { name: /Type a number/u }));
    await user.type(within(popover).getByRole("textbox", { name: "FTP in watts" }), "260{Enter}");
    await waitFor(() => expect(sent("plan_creation.set")).toHaveLength(1));
    await feed({
      ...card,
      version: card.version + 1,
      overrides: { ...card.overrides, ftp: { kind: "typed", watts: 260 } },
    });

    await user.click(within(popover).getByRole("radio", { name: /Test first/u }));

    await waitFor(() => expect(sent("plan_creation.set")).toHaveLength(2));
    expect(sent("plan_creation.set")[1]).toMatchObject({
      key: "overrides",
      value: { ftp: { kind: "test-first" } },
    });
  });
});
