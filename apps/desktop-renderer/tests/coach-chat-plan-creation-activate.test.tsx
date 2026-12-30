import type {
  ChatPlan,
  ListPlansResult,
  PlanCreationActivateRpcParams,
  PlanCreationCardModel,
} from "@enduragent/coach-contract";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { FlowCard } from "../src/ui/coach-chat/plan-creation/FlowCard";
import type { RendererUsageEvent } from "../src/usage-events/types";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { planCreationCard } from "./plan-creation-fixtures";

type Card = PlanCreationCardModel;

const ACTIVATED = {
  status: "activated",
  creationId: "01J00000000000000000000000",
  planId: "01J0000000000000000000000P",
  closedPlanId: null,
  activatedAt: "1998-12-07",
};
const OLD_REFUSAL =
  "The current Plan could not be read. Open the Calendar to refresh it before activating.";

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

function listed(creation: Card | null): ListPlansResult {
  return {
    calendarConnected: true,
    legacy: null,
    creation,
    active: null,
    changesPaused: null,
    changes: [],
    decided: [],
    closed: [],
  };
}

let chat: ReturnType<typeof startChatOnScreen>;
let answers: Record<string, (params: never) => unknown>;
let recorded: RendererUsageEvent[];
const sent = (method: string) =>
  chat.coach.calls.filter((call) => call.method === method).map(({ params }) => params);
const planEvents = () => recorded.filter(({ name }) => name.startsWith("plan_"));

beforeEach(() => {
  chat = startChatOnScreen();
  answers = {};
  recorded = [];
  chat.coach.answer = (method, params) => {
    const answer = answers[method];
    if (answer === undefined) throw new Error(`no answer for ${method}`);
    return answer(params as never);
  };
  const actions = useEnduragentStore.getState().coachChatActions;
  if (actions === null) throw new Error("the Chat has no actions");
  vi.spyOn(actions, "record").mockImplementation((event) => void recorded.push(event));
});
afterEach(() => {
  cleanup();
  chat.close();
  vi.restoreAllMocks();
});

async function openUnread(card: Card) {
  renderLocalized(<FlowCard />);
  await act(() => chat.show(chatState({ plan: plan(card), unread: ["plan"] })));
  return userEvent.setup();
}

async function openRead(card: Card) {
  renderLocalized(<FlowCard />);
  await act(() => chat.show(chatState({ plan: plan(card) })));
  return userEvent.setup();
}

describe("Activate Plan when the Chat has not read the Plan", () => {
  it("reads the Plan itself and opens the confirmation, with no detour to the Calendar", async () => {
    const card = planCreationCard("draft");
    answers["plan.list"] = () => listed(card);
    answers["plan_creation.activate"] = () => ACTIVATED;
    const user = await openUnread(card);
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Activate Plan?" });
    expect(screen.queryByText(OLD_REFUSAL)).toBeNull();
    expect(sent("plan.list")).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "Activate Plan" }));
    await waitFor(() => expect(sent("plan_creation.activate")).toHaveLength(1));
    expect(sent("plan_creation.activate")[0]).toMatchObject({
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
    });
    await waitFor(() =>
      expect(planEvents()).toEqual([
        { name: "plan_activate_pressed" },
        { name: "plan_activate_finished", properties: { outcome: "activated" } },
      ]),
    );
  });

  it("says to try again when its own read fails, and the next press works", async () => {
    const card = planCreationCard("draft");
    answers["plan.list"] = () => {
      throw new Error("the Plan library is busy");
    };
    const user = await openUnread(card);
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Your current Plan could not be checked. Press Activate Plan again.",
    );
    expect(planEvents()).toEqual([
      { name: "plan_activate_pressed" },
      { name: "plan_activate_finished", properties: { outcome: "refused", reason: "plan-unread" } },
    ]);
    answers["plan.list"] = () => listed(card);
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    expect(await screen.findByRole("dialog", { name: "Activate Plan?" })).toBeTruthy();
  });
});

describe("Activate Plan when the answer does not come back", () => {
  it("asks again with the same command and ends activated", async () => {
    const card = planCreationCard("draft");
    let calls = 0;
    answers["plan_creation.activate"] = () => {
      calls += 1;
      if (calls === 1) throw new Error("the connection closed");
      return ACTIVATED;
    };
    const user = await openRead(card);
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Activate Plan" }),
    );
    await waitFor(() => expect(sent("plan_creation.activate")).toHaveLength(2), { timeout: 3000 });
    const [first, second] = sent("plan_creation.activate") as PlanCreationActivateRpcParams[];
    expect(second?.commandId).toBe(first?.commandId);
    await waitFor(() =>
      expect(planEvents()).toEqual([
        { name: "plan_activate_pressed" },
        { name: "plan_activate_finished", properties: { outcome: "activated" } },
      ]),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the command after three lost answers and settles it on the next press", async () => {
    const card = planCreationCard("draft");
    let lost = true;
    answers["plan_creation.activate"] = () => {
      if (lost) throw new Error("the connection closed");
      return ACTIVATED;
    };
    const user = await openRead(card);
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Activate Plan" }),
    );
    expect((await screen.findByRole("alert", {}, { timeout: 4000 })).textContent).toBe(
      "Activation could not be confirmed. Press Activate Plan to check again.",
    );
    expect(sent("plan_creation.activate")).toHaveLength(3);
    lost = false;
    await user.click(screen.getByRole("button", { name: "Activate Plan" }));
    await waitFor(() => expect(sent("plan_creation.activate")).toHaveLength(4));
    const commands = (sent("plan_creation.activate") as PlanCreationActivateRpcParams[]).map(
      ({ commandId }) => commandId,
    );
    expect(new Set(commands).size).toBe(1);
    await waitFor(() =>
      expect(planEvents().at(-1)).toEqual({
        name: "plan_activate_finished",
        properties: { outcome: "activated" },
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  }, 15_000);
});

describe("Discard", () => {
  it("records the step the creation was discarded on", async () => {
    answers["plan_creation.discard"] = () => ({ status: "discarded" });
    const user = await openRead(planCreationCard("draft"));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Discard creation" }),
    );
    await waitFor(() =>
      expect(planEvents()).toEqual([
        { name: "plan_creation_discarded", properties: { step: "draft" } },
      ]),
    );
  });
});
