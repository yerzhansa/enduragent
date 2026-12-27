import type { ChatPlan, ChatState, PlanCreationCardModel } from "@enduragent/coach-contract";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { givesWayToDraft, type ChatNotice } from "../src/coach-chat/notice";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { FREE_COACH_FLOWS_START, type FreeCoachActions } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { NoticePlace } from "../src/ui/coach-chat/NoticePlace";
import { FlowCard, PlanCreationProvider } from "../src/ui/coach-chat/plan-creation/FlowCard";
import { LogViewContext } from "../src/ui/coach-chat/plan-creation/parts";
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
interface Watched {
  readonly node: Element;
  readonly rootMargin: string | undefined;
  readonly tell: (ratio: number) => void;
}

let watched: Watched | null;
const bringIntoView = vi.fn<(element: Element) => void>();

beforeEach(() => {
  chat = startChatOnScreen();
  watched = null;
  bringIntoView.mockClear();
  useEnduragentStore.setState({ freeCoachActions });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly #tell: (entries: readonly { intersectionRatio: number }[]) => void;
      readonly #rootMargin: string | undefined;
      #watched: Watched | null = null;
      constructor(
        tell: (entries: readonly { intersectionRatio: number }[]) => void,
        options: IntersectionObserverInit,
      ) {
        this.#tell = tell;
        this.#rootMargin = options.rootMargin;
      }
      observe(node: Element): void {
        this.#watched = {
          node,
          rootMargin: this.#rootMargin,
          tell: (intersectionRatio) => this.#tell([{ intersectionRatio }]),
        };
        watched = this.#watched;
      }
      disconnect(): void {
        if (watched === this.#watched) watched = null;
      }
    },
  );
});
afterEach(() => {
  cleanup();
  chat.close();
  useEnduragentStore.setState({ freeCoachFlows: FREE_COACH_FLOWS_START, freeCoachActions: null });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (card: Card, values: Partial<ChatState> = {}) =>
  act(() => chat.show(chatState({ plan: plan(card), ...values })));

async function open(card: Card, values: Partial<ChatState> = {}, jumpShown = false) {
  renderLocalized(
    <PlanCreationProvider>
      <div role="log">
        <LogViewContext value={{ jumpShown, bringIntoView }}>
          <FlowCard />
        </LogViewContext>
      </div>
      <div data-testid="slot">
        <NoticePlace />
      </div>
    </PlanCreationProvider>,
  );
  await show(card, values);
  return userEvent.setup();
}

const scrollTo = (ratio: number) => act(() => watched?.tell(ratio));
const slot = () => within(screen.getByTestId("slot"));

const freeCoachActions: FreeCoachActions = {
  signIn: vi.fn(),
  reopen: vi.fn(),
  cancel: vi.fn(),
  signOut: vi.fn(),
  deleteAccount: vi.fn(),
  readCatalog: vi.fn(),
  buyCredits: vi.fn(),
  dismissBuyCredits: vi.fn(),
  chooseAnotherAi: vi.fn(),
};

describe("the Draft line in the notice slot", () => {
  it("stays away while the Draft's own Activate Plan button is fully in view", async () => {
    await open(planCreationCard("draft"));
    expect(watched?.node.textContent).toBe("Activate Plan");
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

const READY = "Your Draft is ready.Activate Plan";
const CHANGED = "Your Draft changed. Check it before you activate.Show Draft";
const line = () => slot().queryByRole("status")?.textContent ?? null;

function withDraft(card: Card, change: Partial<NonNullable<Card["draft"]>>): Card {
  if (card.draft === null) throw new Error("the card has no Draft");
  return { ...card, draft: { ...card.draft, ...change } };
}

const rebuilt = (card: Card): Card =>
  withDraft(card, { ftp: 262, outputFingerprint: "c".repeat(64) });

function resynced(card: Card): Card {
  const input = card.draft?.input;
  if (input === undefined || input.history === null) throw new Error("the Draft has no history");
  const history = { ...input.history, longestRideSeconds: 12_000 };
  return withDraft(card, { input: { ...input, history }, outputFingerprint: "d".repeat(64) });
}

describe("a Draft that changed since the athlete last saw its button", () => {
  it("offers Show Draft until the changed Draft is in view, then Activate Plan again", async () => {
    const card = planCreationCard("draft");
    await open(card);
    await scrollTo(1);
    await scrollTo(0);
    expect(line()).toBe(READY);
    await show(rebuilt(card));
    expect(line()).toBe(CHANGED);
    await scrollTo(0);
    expect(line()).toBe(CHANGED);
    await scrollTo(1);
    expect(line()).toBeNull();
    await scrollTo(0);
    expect(line()).toBe(READY);
  });

  it("does not count a Draft as seen when its change pushes the button out of view", async () => {
    const card = planCreationCard("draft");
    await open(card);
    await scrollTo(1);
    await show(rebuilt(card));
    await scrollTo(0);
    expect(line()).toBe(CHANGED);
  });

  it("offers Show Draft for a Draft that changed before its button was ever in view", async () => {
    const card = planCreationCard("draft");
    await open(card);
    await scrollTo(0);
    expect(line()).toBe(READY);
    await show(rebuilt(card));
    expect(line()).toBe(CHANGED);
    await show(card);
    expect(line()).toBe(READY);
  });

  it("offers and activates a Draft that looks the same after a late ride synced", async () => {
    const card = planCreationCard("draft");
    chat.coach.answer = () => ({ status: "draft-changed" });
    const user = await open(card);
    await scrollTo(1);
    await scrollTo(0);
    await user.click(lineButton());
    const dialog = await screen.findByRole("dialog");
    await show(resynced(card));
    await user.click(within(dialog).getByRole("button", { name: "Activate Plan" }));
    expect(line()).toBe(READY);
    await waitFor(() =>
      expect(
        chat.coach.calls.find(({ method }) => method === "plan_creation.activate")?.params,
      ).toMatchObject({ outputFingerprint: "d".repeat(64) }),
    );
  });

  it("does not compare the Draft with one from an earlier creation", async () => {
    const card = planCreationCard("draft");
    await open(card);
    await scrollTo(1);
    await show({ ...rebuilt(card), creationId: "01J00000000000000000000001" });
    await scrollTo(0);
    expect(line()).toBe(READY);
  });

  it("offers Activate Plan after a refused activation once the changed Draft was in view", async () => {
    const card = planCreationCard("draft");
    chat.coach.answer = () => ({ status: "draft-changed" });
    const user = await open(card);
    await scrollTo(0);
    await user.click(slot().getByRole("button", { name: "Activate Plan" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Activate Plan" }),
    );
    await waitFor(() => expect(document.activeElement).toBe(draftButton()));
    await show(rebuilt(card));
    await scrollTo(1);
    await scrollTo(0);
    expect(line()).toBe(READY);
  });
});

describe("a Draft that changes while the confirmation is open", () => {
  it("is not activated unseen, and comes into view instead", async () => {
    const card = planCreationCard("draft");
    const user = await open(card);
    await scrollTo(0);
    await user.click(lineButton());
    const dialog = await screen.findByRole("dialog");
    await show(rebuilt(card));
    await user.click(within(dialog).getByRole("button", { name: "Activate Plan" }));
    await waitFor(() => expect(document.activeElement).toBe(draftButton()));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector('[data-parity="draft.changed"]')).not.toBeNull();
    expect(bringIntoView).toHaveBeenLastCalledWith(draftButton());
    expect(chat.coach.calls.some(({ method }) => method === "plan_creation.activate")).toBe(false);
  });
});

describe("Activate Plan in the line while the Plan was not read yet", () => {
  const answerPlan = (creation: Card) => ({
    calendarConnected: true,
    legacy: null,
    creation,
    active: null,
    changesPaused: null,
    changes: [],
    decided: [],
    closed: [],
  });

  it("opens the confirmation when the Draft still looks the same", async () => {
    const card = planCreationCard("draft");
    chat.coach.answer = (method) =>
      method === "plan.list" ? answerPlan(resynced(card)) : { status: "draft-changed" };
    const user = await open(card, { unread: ["plan"] });
    await scrollTo(0);
    await user.click(lineButton());
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Activate Plan" }));
    await waitFor(() =>
      expect(chat.coach.calls.map(({ method }) => method)).toContain("plan_creation.activate"),
    );
  });

  it("shows the Draft instead when the read brings a changed one", async () => {
    const card = planCreationCard("draft");
    chat.coach.answer = () => answerPlan(rebuilt(card));
    const user = await open(card, { unread: ["plan"] });
    await scrollTo(0);
    await user.click(lineButton());
    await waitFor(() => expect(bringIntoView).toHaveBeenCalledWith(draftButton()));
    expect(document.querySelector('[data-parity="draft.changed"]')).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("brings the reason into view and leaves the athlete in the box they moved to", async () => {
    let fail: (error: Error) => void = () => undefined;
    chat.coach.answer = () => new Promise((_, reject) => (fail = reject));
    const user = await open(planCreationCard("draft"), { unread: ["plan"] });
    await scrollTo(0);
    const box = document.body.appendChild(document.createElement("textarea"));
    await user.click(lineButton());
    await user.click(box);
    await act(async () => fail(new Error("the Plan library is busy")));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Your current Plan could not be checked. Press Activate Plan again.",
    );
    await waitFor(() => expect(bringIntoView).toHaveBeenCalledWith(draftButton()));
    expect(document.activeElement).toBe(box);
    box.remove();
  });
});

describe("a saved creation when the app starts", () => {
  it.each(["goal", "week", "limits"] as const)(
    "leaves focus alone when the Chat loads on the %s step",
    async (step) => {
      const before = document.activeElement;
      await open(planCreationCard(step));
      await act(async () => undefined);
      expect(document.activeElement).toBe(before);
    },
  );
});

describe("how much of the log counts as in view", () => {
  it("leaves out the end of the log that fades under Jump to latest", async () => {
    const card = planCreationCard("draft");
    await open(card);
    expect(watched?.rootMargin).toBe("0px 0px -0px 0px");
    cleanup();
    await open(card, {}, true);
    expect(watched?.rootMargin).toBe("0px 0px -48px 0px");
  });
});

const draftButton = () =>
  document.querySelector<HTMLButtonElement>('[data-opens-confirm="activate"]');
const lineButton = () => slot().getByRole("button", { name: "Activate Plan" });

describe("focus around the confirmation", () => {
  it("returns to the line's button after Cancel in a dialog opened from the line", async () => {
    const user = await open(planCreationCard("draft"));
    await scrollTo(0);
    const landed = vi.fn();
    draftButton()?.addEventListener("focus", landed);
    await user.click(lineButton());
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(lineButton());
    expect(landed).not.toHaveBeenCalled();
  });

  it("returns to the Draft's button when the line has gone", async () => {
    const user = await open(planCreationCard("draft"));
    await scrollTo(0);
    await user.click(lineButton());
    await scrollTo(1);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(draftButton()));
  });

  it("returns to the Draft's button in a dialog opened from the Draft", async () => {
    const user = await open(planCreationCard("draft"));
    await scrollTo(0);
    await user.click(lineButton());
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(draftButton() as HTMLElement);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(draftButton()));
  });

  it("stays in the open dialog when the Plan cannot be checked", async () => {
    const card = planCreationCard("draft");
    chat.coach.answer = () => {
      throw new Error("the Plan library is busy");
    };
    const user = await open(card);
    await scrollTo(0);
    await user.click(lineButton());
    const dialog = await screen.findByRole("dialog");
    await show(card, { unread: ["plan"] });
    const landed = vi.fn();
    draftButton()?.addEventListener("focus", landed);
    await user.click(within(dialog).getByRole("button", { name: "Activate Plan" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Your current Plan could not be checked. Press Activate Plan again.",
    );
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(landed).not.toHaveBeenCalled();
  });

  it("goes to the Draft when an activation is unconfirmed, and again when it still is", async () => {
    chat.coach.answer = () => {
      throw new Error("the connection closed");
    };
    const uncertain = "Activation could not be confirmed. Press Activate Plan to check again.";
    const user = await open(planCreationCard("draft"));
    await scrollTo(0);
    await user.click(lineButton());
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Activate Plan" }),
    );
    expect((await screen.findByRole("alert", {}, { timeout: 4000 })).textContent).toBe(uncertain);
    await waitFor(() => expect(document.activeElement).toBe(draftButton()));

    await user.click(lineButton());
    expect(screen.queryByRole("alert")).toBeNull();
    expect((await screen.findByRole("alert", {}, { timeout: 4000 })).textContent).toBe(uncertain);
    await waitFor(() => expect(document.activeElement).toBe(draftButton()));
  }, 15_000);
});

describe("focus when the line comes or goes", () => {
  it("goes to the Draft's button without a scroll when the line leaves with focus in it", async () => {
    const user = await open(planCreationCard("draft"));
    await scrollTo(0);
    await user.click(lineButton());
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(lineButton()));
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await scrollTo(1);
    expect(document.activeElement).toBe(draftButton());
    expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }]);
  });

  it("closes the open info of the notice it covers and takes its focus", async () => {
    const user = await open(planCreationCard("draft"), { freeCoach: LOW_CREDITS });
    await scrollTo(1);
    await user.click(slot().getByRole("button", { name: "About free credits" }));
    await screen.findByRole("dialog");
    await scrollTo(0);
    await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(lineButton()));
  });

  it("stays where it is when the line leaves without focus in it", async () => {
    await open(planCreationCard("draft"));
    await scrollTo(0);
    await scrollTo(1);
    expect(document.activeElement).toBe(document.body);
  });

  it("goes to the line when the line covers the notice that has focus", async () => {
    await open(planCreationCard("draft"), { freeCoach: LOW_CREDITS });
    await scrollTo(1);
    const buy = slot().getByRole("button", { name: "Buy credits" });
    await act(() => buy.focus());
    await scrollTo(0);
    expect(document.activeElement).toBe(lineButton());
  });
});

const LOW_CREDITS = {
  ...FREE_COACH_SIGNED_OUT,
  selected: true,
  keyStored: true,
  usedBefore: true,
  state: "low",
  credits: 3,
} as const;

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

  it("keeps the notice it covers mounted, unreadable and out of reach", async () => {
    await open(planCreationCard("draft"), { freeCoach: LOW_CREDITS });
    await scrollTo(1);
    const notice = document.querySelector('[data-chat-notice="free-coach-low"]');
    expect(notice?.closest("[inert]")).toBeNull();
    await scrollTo(0);
    expect(notice?.isConnected).toBe(true);
    expect(notice?.closest("[inert]")).toHaveAttribute("aria-hidden", "true");
    expect(notice?.closest("[inert]")).toHaveClass("invisible");
    expect(slot().queryByRole("button", { name: "Buy credits" })).toBeNull();
    await scrollTo(1);
    expect(document.querySelector('[data-chat-notice="free-coach-low"]')).toBe(notice);
    expect(slot().getByRole("button", { name: "Buy credits" })).toBeVisible();
  });

  it("leaves an open Buy credits message in place, and shows once it closes", async () => {
    await open(planCreationCard("draft"), { freeCoach: LOW_CREDITS });
    const buying = (buyCredits: "low_credits_notice" | null) =>
      act(() =>
        useEnduragentStore.setState({ freeCoachFlows: { ...FREE_COACH_FLOWS_START, buyCredits } }),
      );
    await buying("low_credits_notice");
    await scrollTo(0);
    expect(line()).toMatch(/^Credit packs aren’t ready yet/u);
    await buying(null);
    expect(line()).toBe(READY);
    expect(document.activeElement).toBe(lineButton());
  });
});
