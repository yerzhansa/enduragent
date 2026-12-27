import type {
  AttachmentAdmissionReadModel,
  ChatState,
  PlanCreationCardModel,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPlanCreation } from "../src/coach-chat/plan-creation";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { Composer } from "../src/ui/coach-chat/Composer";
import { CoachMessage, Entry } from "../src/ui/coach-chat/Messages";
import { chatState, memoryStorage, startChatOnScreen } from "./coach-chat-harness";
import { recordCoachUsage } from "./coach-usage-recording";
import { CONNECTED, answer, startWith, stopFreeCoach } from "./free-coach-settings-harness";
import { FreeCoachRow } from "../src/ui/free-coach/FreeCoachRow";
import { renderLocalized } from "./language-harness";
import { TEST_LLM_CONFIGURATION } from "./onboarding-harness";
import { HISTORY_WEEK, planCreationCard } from "./plan-creation-fixtures";

const DAY = "2031-05-14";
const SECRETS = [
  DAY,
  "Private workout",
  "private-file",
  "private.example",
  "Private question",
  "Valley Gran Fondo",
  "01J0000000000000000000000",
  "card:private",
];

let usage: ReturnType<typeof recordCoachUsage>;
let chat: ReturnType<typeof startChatOnScreen>;

beforeEach(() => {
  usage = recordCoachUsage();
  chat = startChatOnScreen();
});
afterEach(() => {
  chat.close();
  usage.stop(SECRETS);
});

const show = (values: Partial<ChatState>) => act(() => chat.show(chatState(values)));

describe("usage events of Chat controls", () => {
  it("names the starter that was sent, and nothing when it was not sent", async () => {
    useEnduragentStore.setState({
      onboarding: {
        ...READY_ONBOARDING,
        readiness: { provider: true, trainingData: true },
        configuration: {
          ...TEST_LLM_CONFIGURATION,
          active: { provider: "deepseek", model: "deepseek-v4-flash", kind: "listed" },
        },
      } as never,
    });
    await show({});
    renderLocalized(<ChatView />);
    const [first] = within(
      document.querySelector<HTMLElement>("[data-starter-prompts]")!,
    ).getAllByRole("button");
    await userEvent.click(first!);
    expect(usage.named("starter_prompt_used")).toEqual([
      { name: "starter_prompt_used", properties: { starter: "review-latest-ride" } },
    ]);
  });

  const asked = {
    seq: 4,
    localDay: DAY,
    entry: {
      kind: "decision-requested",
      recordedAt: `${DAY}T08:00:00.000Z`,
      athleteText: "Private question",
      decision: {
        status: "unanswered",
        decisionId: "q1",
        chatId: "desktop",
        messageId: "m1",
        question: "Private question",
        options: ["one", "two"].map((id) => ({
          id,
          label: `Private question ${id}`,
          description: "d",
          recommended: false,
          consequence: "c",
        })),
      },
    },
  } as TimelinePageItem;
  const question = { questionId: "q1", entrySeq: 4, answer: "open", optionId: null } as const;

  it("says if a question was answered or skipped, by click or key", async () => {
    await show({ items: [asked], question });
    renderLocalized(<Entry item={asked} />);
    await userEvent.click(screen.getByRole("button", { name: /Private question one/u }));
    screen.getByRole("button", { name: /Private question one/u }).focus();
    await userEvent.keyboard("2");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Skip question" }));
    expect(usage.named("question_answered").map((event) => event)).toEqual(
      [
        { decision: "answered", by: "click" },
        { decision: "answered", by: "key" },
        { decision: "skipped", by: "key" },
        { decision: "skipped", by: "click" },
      ].map((properties) => ({ name: "question_answered", properties })),
    );
  });

  it("says nothing about a question the coach refused to answer", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "gone" });
    await show({ items: [asked], question });
    renderLocalized(<Entry item={asked} />);
    await userEvent.click(screen.getByRole("button", { name: /Private question one/u }));
    expect(usage.named("question_answered")).toEqual([]);
  });

  it("names how a file came and its kind, and why one was refused", async () => {
    const admitted = [
      { status: "accepted", selectionId: "a", displayName: "private-file.png" },
      { status: "accepted", selectionId: "b", displayName: "private-file.FIT" },
      { status: "accepted", selectionId: "c", displayName: "private-file.pdf" },
      { status: "accepted", selectionId: "d", displayName: "private-file.zwo" },
      { status: "accepted", selectionId: "e", displayName: "private-file.private" },
      {
        status: "rejected",
        selectionId: "f",
        displayName: "private-file",
        reason: "message_limit",
      },
      { status: "rejected", selectionId: "g", displayName: "private-file", reason: "storage_full" },
      { status: "rejected", selectionId: "h", displayName: "private-file", reason: "other" },
      { status: "storage_failed", selectionId: "i", displayName: "private-file", retryable: true },
    ] as unknown as AttachmentAdmissionReadModel[];
    chat.close();
    chat = startChatOnScreen(memoryStorage(), async () => admitted);
    await show({});
    renderLocalized(<Composer onNewest={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Attach files" }));
    expect(usage.named("attachment_added")).toEqual(
      ["image", "activity", "document", "workout"].map((kind) => ({
        name: "attachment_added",
        properties: { how: "choose", kind },
      })),
    );
    expect(usage.named("attachment_failed")).toEqual(
      ["limit", "storage", "rejected", "storage"].map((reason) => ({
        name: "attachment_failed",
        properties: { reason },
      })),
    );
    const image = new File(["x"], "x.png", { type: "image/png" });
    fireEvent.paste(screen.getByRole("textbox"), {
      clipboardData: { items: [{ type: "image/png", kind: "file", getAsFile: () => image }] },
    });
    await waitFor(() =>
      expect(usage.events).toContainEqual({
        name: "attachment_added",
        properties: { how: "paste", kind: "image" },
      }),
    );
  });

  it("counts a link in a reply without its address", () => {
    renderLocalized(<CoachMessage text="See [this](https://private.example/page)." />);
    const link = screen.getByRole("link", { name: "this" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(usage.events).toEqual([
      { name: "external_link_opened", properties: { target: "coach-reply" } },
    ]);
  });
});

describe("usage events of coach cards", () => {
  const cardItem = (seq: number, card: object, localDay = DAY) =>
    ({
      seq,
      localDay,
      entry: {
        kind: "card",
        cardId: `card:private:${seq}`,
        recordedAt: `${localDay}T07:00:00.000Z`,
        card,
      },
    }) as TimelinePageItem;
  const WORKOUT = {
    planWorkoutId: "01J0000000000000000000000A",
    name: "Private workout",
    durationS: 5400,
  };
  const morning = (seq: number, localDay = DAY) =>
    cardItem(
      seq,
      {
        cardType: "morning-check",
        localDay,
        workout: WORKOUT,
        facts: {
          hrv: { ms: 58, changePercent: -12 },
          sleepS: 20_400,
          form: -11,
          restingHeartRateBpm: 49,
        },
        body: "Private workout",
        actions: ["ride-as-planned", "make-it-easier"],
      },
      localDay,
    );

  it("counts a card once in a session, and never one whose day has passed", async () => {
    const open = morning(101);
    const passed = morning(102, "2031-05-12");
    await show({ items: [passed, open] });
    for (const item of [open, open, passed]) renderLocalized(<Entry item={item} />).unmount();
    expect(usage.events).toEqual([
      { name: "coach_card_shown", properties: { card: "morning-check" } },
    ]);
  });

  it("names an answer only once the coach took it, and a question for the coach", async () => {
    const item = morning(103);
    await show({ items: [item] });
    renderLocalized(<Entry item={item} />);
    usage.events.length = 0;
    chat.coach.answer = () => ({ schemaVersion: 1, status: "refused", reason: "unknown-card" });
    await userEvent.click(screen.getByRole("button", { name: "Ride as planned" }));
    expect(usage.events).toEqual([]);
    chat.coach.answer = () => ({ schemaVersion: 1, status: "answered", item });
    await userEvent.click(screen.getByRole("button", { name: "Ride as planned" }));
    await userEvent.click(screen.getByRole("button", { name: "Make it easier" }));
    expect(usage.events).toEqual([
      {
        name: "coach_card_answered",
        properties: { card: "morning-check", answer: "ride-as-planned" },
      },
      {
        name: "coach_card_answered",
        properties: { card: "morning-check", answer: "make-it-easier" },
      },
      { name: "ask_coach_opened", properties: { from: "coach-card" } },
    ]);
  });
});

describe("usage events of Plan creation", () => {
  const plan = (creation: PlanCreationCardModel): ChatState["plan"] => ({
    calendarConnected: true,
    changesPaused: null,
    creation,
    active: null,
    pending: [],
    decided: [],
  });
  const start = async (card: PlanCreationCardModel) => {
    await show({ plan: plan(card) });
    const state = () => useEnduragentStore.getState().coachChat.state;
    const creation = createPlanCreation({
      creation: () => state()?.plan?.creation ?? null,
      active: () => state()?.plan?.active,
      lastSeq: () => null,
      actions: () => useEnduragentStore.getState().coachChatActions,
      readPlan: async () => undefined,
    });
    creation.follow(card);
    return creation;
  };

  it("names the kind of goal and never the event", async () => {
    const card = planCreationCard("goal");
    chat.coach.answer = () => ({ status: "set", planCreation: card });
    const creation = await start(card);
    creation.set({
      key: "goal",
      value: { kind: "event-manual", name: "Valley Gran Fondo", date: "2031-08-01" },
    });
    await vi.waitFor(() => expect(usage.events).not.toEqual([]));
    expect(usage.events).toEqual([
      { name: "plan_goal_chosen", properties: { kind: "event-typed" } },
    ]);
  });

  it("names each part of the usual week that changed in the Draft", async () => {
    const card = planCreationCard("draft");
    chat.coach.answer = () => ({ status: "set", planCreation: card });
    const creation = await start(card);
    creation.set({
      key: "week",
      value: { ...HISTORY_WEEK, weeklyHoursLimit: 8, longestWorkoutHours: 2 },
    });
    await vi.waitFor(() => expect(usage.events).not.toEqual([]));
    expect(usage.events).toEqual([
      { name: "plan_draft_edited", properties: { field: "hours" } },
      { name: "plan_draft_edited", properties: { field: "longest" } },
    ]);
  });

  it("shows one error when a change is not saved, and no change", async () => {
    chat.coach.answer = () => {
      throw new Error("not saved");
    };
    const creation = await start(planCreationCard("draft"));
    creation.set({ key: "limits", value: { rules: [] } });
    await vi.waitFor(() =>
      expect(usage.events).toEqual([
        { name: "error_shown", properties: { where: "plan-creation.failed" } },
      ]),
    );
  });
});

describe("usage events of deleting the account", () => {
  afterEach(stopFreeCoach);

  it("counts the start once, also when the athlete tries again after a failure", async () => {
    const test = await startWith(CONNECTED);
    const user = userEvent.setup();
    renderLocalized(<FreeCoachRow switchAi={() => null} />);
    await user.click(screen.getByRole("button", { name: "Delete Enduragent account" }));
    expect(usage.events).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    await answer(test.erase(), { status: "failed" });
    test.nextErase();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(usage.events).toEqual([
      { name: "account_delete_started", properties: { from: "setup" } },
      { name: "error_shown", properties: { where: "free-coach.failed" } },
    ]);
    vi.restoreAllMocks();
  });
});
