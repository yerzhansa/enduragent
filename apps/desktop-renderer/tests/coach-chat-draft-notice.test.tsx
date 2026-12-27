import type { ChatPlan, PlanCreationCardModel } from "@enduragent/coach-contract";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { givesWayToDraft, type ChatNotice } from "../src/coach-chat/notice";
import { NoticePlace } from "../src/ui/coach-chat/NoticePlace";
import { FlowCard, PlanCreationProvider } from "../src/ui/coach-chat/plan-creation/FlowCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { planCreationCard } from "./plan-creation-fixtures";

type Card = PlanCreationCardModel;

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
let watched: { readonly node: Element; readonly tell: (ratio: number) => void }[];

beforeEach(() => {
  chat = startChatOnScreen();
  watched = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly #tell: (entries: readonly { intersectionRatio: number }[]) => void;
      constructor(tell: (entries: readonly { intersectionRatio: number }[]) => void) {
        this.#tell = tell;
      }
      observe(node: Element): void {
        watched.push({ node, tell: (intersectionRatio) => this.#tell([{ intersectionRatio }]) });
      }
      disconnect(): void {}
    },
  );
});
afterEach(() => {
  cleanup();
  chat.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open(card: Card) {
  renderLocalized(
    <PlanCreationProvider>
      <div role="log">
        <FlowCard />
      </div>
      <div data-testid="slot">
        <NoticePlace />
      </div>
    </PlanCreationProvider>,
  );
  await act(() => chat.show(chatState({ plan: plan(card) })));
  return userEvent.setup();
}

const scrollTo = (ratio: number) => act(() => watched.at(-1)?.tell(ratio));
const slot = () => within(screen.getByTestId("slot"));

describe("the Draft line in the notice slot", () => {
  it("stays away while the Draft's own Activate Plan button is fully in view", async () => {
    await open(planCreationCard("draft"));
    expect(watched.at(-1)?.node.textContent).toBe("Activate Plan");
    await scrollTo(1);
    expect(slot().queryByRole("status")).toBeNull();
  });

  it("offers Activate Plan when the Draft's own button is cut off, and opens the same confirmation", async () => {
    const user = await open(planCreationCard("draft"));
    await scrollTo(0.6);
    expect(slot().getByRole("status").textContent).toBe("Your Draft is ready.Activate Plan");
    await user.click(slot().getByRole("button", { name: "Activate Plan" }));
    expect(await screen.findByRole("dialog", { name: "Activate Plan?" })).not.toBeNull();
    expect(chat.coach.calls.some(({ method }) => method === "plan_creation.activate")).toBe(false);
    await scrollTo(1);
    expect(slot().queryByRole("status")).toBeNull();
  });

  it("stays away for a Draft with no workouts", async () => {
    const card = planCreationCard("draft");
    const empty: Card = {
      ...card,
      draft:
        card.draft === null
          ? null
          : { ...card.draft, weeks: card.draft.weeks.map((week) => ({ ...week, workouts: [] })) },
    };
    await open(empty);
    await scrollTo(0);
    expect(slot().queryByRole("status")).toBeNull();
  });

  it("stays away while the athlete changes an answer", async () => {
    const user = await open(planCreationCard("draft"));
    await scrollTo(0);
    expect(slot().getByRole("status")).not.toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Change" })[0] as HTMLElement);
    expect(slot().queryByRole("status")).toBeNull();
  });
});

describe("which notices the Draft line replaces", () => {
  const notices: readonly ChatNotice[] = [
    { kind: "free-coach-out", credits: 0 },
    { kind: "free-coach-other-device" },
    { kind: "spend-cap", capUsd: 5, waits: true },
    { kind: "ai-check", status: "unreachable", provider: "openrouter" },
    { kind: "free-coach-held", submissionId: null },
    { kind: "free-model" },
    { kind: "free-coach-low", credits: 3 },
    { kind: "connecting" },
  ];

  it("replaces only the free-model, low-credits and connecting notices", () => {
    expect(givesWayToDraft(null)).toBe(true);
    expect(notices.filter(givesWayToDraft).map(({ kind }) => kind)).toEqual([
      "free-model",
      "free-coach-low",
      "connecting",
    ]);
  });
});
