import { renderLocalized as render } from "./language-harness";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FreeCoachView } from "@enduragent/coach-contract";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { offeredLanes, type SetupLane } from "../src/onboarding/lanes";
import { createOnboardingState } from "../src/onboarding/machine";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { AiLaneMenu } from "../src/ui/onboarding/AiLaneMenu";
import { chatState, OPEN_CHAT } from "./coach-chat-harness";
import {
  laneItems,
  laneMenu,
  mountWizard,
  openLaneMenu,
  panel,
  resetOnboardingStore,
  testBridge,
  TEST_LLM_CONFIGURATION,
} from "./onboarding-harness";

const OWN_LANES: readonly SetupLane[] = ["claude-cli", "openai-codex", "openrouter", "api-key"];
const WITH_FREE_COACH: readonly SetupLane[] = ["free-coach", ...OWN_LANES];

const SIGNING_IN: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "signing-in",
  signIn: { phase: "waiting-for-browser" },
};

let stop: () => void = () => undefined;

function freeCoachBridge() {
  return {
    freeCoachOffered: vi.fn(async () => true),
    freeCoachSignIn: vi.fn(() => new Promise<never>(() => undefined)),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
    freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
}

async function startOffered(feed: FreeCoachView = FREE_COACH_SIGNED_OUT, offered = true) {
  const bridge = freeCoachBridge();
  bridge.freeCoachOffered.mockResolvedValue(offered);
  useEnduragentStore.setState({
    coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: feed }) },
  });
  await act(async () => {
    stop = startFreeCoach(useEnduragentStore, bridge, { record: vi.fn() });
  });
  return bridge;
}

function setFeed(feed: FreeCoachView): void {
  act(() => {
    useEnduragentStore.setState({
      coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: feed }) },
    });
  });
}

function mountMenu(lane: SetupLane | null = "openrouter", lanes = WITH_FREE_COACH) {
  const onChoose = vi.fn<(lane: SetupLane) => void>();
  render(
    <AiLaneMenu
      triggerRef={createRef<HTMLButtonElement>()}
      disabled={false}
      providerShown={lane !== null}
      lane={lane}
      lanes={lanes}
      note={null}
      onChoose={onChoose}
      onRecheckClaudeCli={vi.fn()}
    />,
  );
  return { onChoose };
}

function item(lane: SetupLane): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-lane="${lane}"]`);
  if (element === null) throw new Error(`no ${lane} item`);
  return element;
}

afterEach(() => {
  stop();
  stop = () => undefined;
  resetOnboardingStore();
  useEnduragentStore.setState({
    activeView: "chat",
    coachChat: EMPTY_CHAT,
    freeCoachFlows: FREE_COACH_FLOWS_START,
    freeCoachOwnAiRequested: false,
  });
});

describe("the offered lanes", () => {
  const wizard = createOnboardingState();

  it("put Free Coach first when it is offered and keep today's order after it (FR-004)", () => {
    const today = offeredLanes(TEST_LLM_CONFIGURATION, wizard);
    expect(today).not.toContain("free-coach");
    expect(offeredLanes(TEST_LLM_CONFIGURATION, wizard, null, true)).toEqual([
      "free-coach",
      ...today,
    ]);
  });

  it("leave Free Coach out with no Google client ID or no configuration", () => {
    expect(offeredLanes(TEST_LLM_CONFIGURATION, wizard, null, false)).not.toContain("free-coach");
    expect(offeredLanes(null, wizard, null, true)).toEqual([]);
  });
});

describe("the Settings Change menu with Free Coach (T082)", () => {
  it("puts Free Coach first in its own group, then Or use your own AI in today's order", async () => {
    const user = userEvent.setup();
    await startOffered();
    mountMenu();
    await openLaneMenu(user);

    expect(laneItems().map((entry) => entry.dataset.lane)).toEqual(WITH_FREE_COACH);
    const groups = within(laneMenu() as HTMLElement).getAllByRole("group");
    expect(groups.map((group) => group.getAttribute("aria-labelledby") !== null)).toEqual([
      true,
      true,
    ]);
    expect(within(groups[0] as HTMLElement).getByText("AI that powers your coach")).toBeVisible();
    expect(
      within(groups[0] as HTMLElement)
        .getAllByRole("menuitemradio")
        .map((entry) => entry.dataset.lane),
    ).toEqual(["free-coach"]);
    expect(within(groups[1] as HTMLElement).getByText("Or use your own AI")).toBeVisible();
    expect(within(groups[1] as HTMLElement).getByText("Or use your own AI")).toHaveClass(
      "mt-[9px]",
    );
    expect(within(groups[0] as HTMLElement).getByText("AI that powers your coach")).not.toHaveClass(
      "mt-[9px]",
    );
    expect(
      within(groups[1] as HTMLElement)
        .getAllByRole("menuitemradio")
        .map((entry) => entry.dataset.lane),
    ).toEqual(OWN_LANES);
    expect(item("free-coach")).toHaveTextContent("Free Coach");
    expect(item("free-coach")).not.toHaveTextContent("API key");
  });

  it("keeps today's one-group menu with no Google client ID", async () => {
    const user = userEvent.setup();
    await startOffered(FREE_COACH_SIGNED_OUT, false);
    mountMenu("openrouter", OWN_LANES);
    await openLaneMenu(user);
    expect(laneItems().map((entry) => entry.dataset.lane)).toEqual(OWN_LANES);
    expect(screen.queryByText("Or use your own AI")).toBeNull();
    expect(within(laneMenu() as HTMLElement).getAllByRole("group")).toHaveLength(1);
    expect(laneMenu()?.querySelector(".mt-\\[9px\\]")).toBeNull();
  });

  it("hints the starter credits from the catalog, or 50 when it was never read (FR-006, F-07)", async () => {
    const user = userEvent.setup();
    await startOffered({
      ...FREE_COACH_SIGNED_OUT,
      catalog: { model: "example/model-a", starterCredits: 30, freeGrants: "open" },
    });
    mountMenu();
    await openLaneMenu(user);
    expect(item("free-coach")).toHaveTextContent("30 free credits included");
    setFeed(FREE_COACH_SIGNED_OUT);
    expect(item("free-coach")).toHaveTextContent("50 free credits included");
  });

  it("says free credits are paused this month when the catalog says so (FR-007)", async () => {
    const user = userEvent.setup();
    await startOffered({
      ...FREE_COACH_SIGNED_OUT,
      catalog: { model: "example/model-a", starterCredits: 30, freeGrants: "paused" },
    });
    mountMenu();
    await openLaneMenu(user);
    expect(item("free-coach")).toHaveTextContent("Free credits are paused this month");
    expect(item("free-coach")).not.toHaveTextContent("30 free credits included");
  });

  it("hints the live balance while Free Coach is in use (B1-07)", async () => {
    const user = userEvent.setup();
    await startOffered({
      ...FREE_COACH_SIGNED_OUT,
      state: "connected",
      selected: true,
      keyStored: true,
      credits: 42,
      usedBefore: true,
    });
    mountMenu("free-coach");
    await openLaneMenu(user);
    expect(item("free-coach")).toHaveTextContent("42 credits left");
    expect(item("free-coach")).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the starter hint when a known balance belongs to a Free Coach that is not selected", async () => {
    const user = userEvent.setup();
    await startOffered({ ...FREE_COACH_SIGNED_OUT, credits: 30, usedBefore: true });
    mountMenu();
    await openLaneMenu(user);
    expect(item("free-coach")).toHaveTextContent("50 free credits included");
    expect(item("free-coach")).not.toHaveTextContent("30 credits left");
  });

  it("marks own lanes only when Free Coach is offered", async () => {
    const user = userEvent.setup();
    await startOffered(FREE_COACH_SIGNED_OUT, false);
    mountMenu("openrouter", OWN_LANES);
    await openLaneMenu(user);
    expect(document.querySelector("[data-own-ai]")).toBeNull();
  });

  it("keeps a Settings request while the menu is disabled", async () => {
    await startOffered();
    act(() => useEnduragentStore.setState({ activeView: "settings" }));
    render(
      <AiLaneMenu
        triggerRef={createRef<HTMLButtonElement>()}
        disabled
        providerShown
        lane="openrouter"
        lanes={WITH_FREE_COACH}
        note={null}
        onChoose={vi.fn()}
        onRecheckClaudeCli={vi.fn()}
      />,
    );
    act(() => useEnduragentStore.getState().requestFreeCoachOwnAi());
    expect(laneMenu()).toBeNull();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
  });

  it("keeps the starter hint after a no-credits result on another lane (B2-15)", async () => {
    const user = userEvent.setup();
    await startOffered({
      ...FREE_COACH_SIGNED_OUT,
      usedBefore: true,
      lastFailure: { kind: "no-credits" },
    });
    mountMenu();
    await openLaneMenu(user);
    expect(item("free-coach")).toHaveTextContent("50 free credits included");
  });

  it("starts the Google sign-in at once when Free Coach is picked (B2-10)", async () => {
    const user = userEvent.setup();
    const bridge = await startOffered();
    const { onChoose } = mountMenu();
    await openLaneMenu(user);
    await user.click(item("free-coach"));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    expect(onChoose).not.toHaveBeenCalled();
    expect(useEnduragentStore.getState().freeCoachFlows.running).toBe("sign-in");
  });

  it("disables Free Coach while a delete's Google step runs (CL-016)", async () => {
    const user = userEvent.setup();
    const bridge = await startOffered({
      ...FREE_COACH_SIGNED_OUT,
      state: "deleting",
      usedBefore: true,
      erase: { phase: "google-for-erase" },
    });
    mountMenu();
    await openLaneMenu(user);
    expect(item("free-coach")).toHaveAttribute("aria-disabled", "true");
    await user.click(item("free-coach"));
    expect(bridge.freeCoachSignIn).not.toHaveBeenCalled();
  });

  it("opens on the first lane under Or use your own AI when asked from Settings (B2-15)", async () => {
    await startOffered({ ...FREE_COACH_SIGNED_OUT, lastFailure: { kind: "no-credits" } });
    act(() => useEnduragentStore.setState({ activeView: "settings" }));
    mountMenu();
    act(() => useEnduragentStore.getState().requestFreeCoachOwnAi());
    await waitFor(() => expect(laneMenu()).not.toBeNull());
    await waitFor(() => expect(item("claude-cli")).toHaveFocus());
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(false);
  });

  it("lands on the first own lane after Choose another AI, also when the menu focuses its list first (B2-15)", async () => {
    const proto = Element.prototype as { getAnimations?: () => Animation[] };
    proto.getAnimations = () => [];
    try {
      const user = userEvent.setup();
      await startOffered({ ...FREE_COACH_SIGNED_OUT, lastFailure: { kind: "no-credits" } });
      act(() => useEnduragentStore.setState({ activeView: "settings" }));
      mountMenu();
      const choose = document.createElement("button");
      choose.textContent = "Choose another AI";
      choose.addEventListener("click", () => useEnduragentStore.getState().requestFreeCoachOwnAi());
      document.body.append(choose);
      await user.click(choose);
      await waitFor(() => expect(laneMenu()).not.toBeNull());
      await waitFor(() => expect(item("claude-cli")).toHaveFocus());
      choose.remove();
    } finally {
      delete proto.getAnimations;
    }
  });

  it("leaves a Chat request for the Chat picker", async () => {
    await startOffered();
    mountMenu();
    act(() => useEnduragentStore.getState().requestFreeCoachOwnAi());
    expect(laneMenu()).toBeNull();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
  });

  it("renames its trigger for the Free Coach row's Switch AI", async () => {
    await startOffered();
    const { FREE_COACH_COPY } = await import("../src/ui/free-coach/copy");
    render(
      <AiLaneMenu
        triggerRef={createRef<HTMLButtonElement>()}
        disabled={false}
        providerShown
        lane="free-coach"
        lanes={WITH_FREE_COACH}
        note={null}
        label={FREE_COACH_COPY.switchAi}
        onChoose={vi.fn()}
        onRecheckClaudeCli={vi.fn()}
      />,
    );
    const trigger = document.querySelector<HTMLElement>('[data-setup-trigger="ai"]');
    expect(trigger).toHaveTextContent("Switch AI");
    expect(trigger?.className).toContain("border-transparent");
  });
});

describe("Free Coach from the Settings AI row (T082)", () => {
  function openRouterBridge() {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.llmConfiguration.mockResolvedValue({
      ...TEST_LLM_CONFIGURATION,
      active: { provider: "openrouter", model: "deepseek/deepseek-v4-flash", kind: "listed" },
    });
    bridge.credentialStatuses.mockResolvedValue([
      { slot: "openrouter", state: "configured", runtimeState: "active" },
    ] as never);
    return bridge;
  }

  it("shows the wait under the selected lane's row with Change disabled and no model picker", async () => {
    const user = userEvent.setup();
    const bridge = await startOffered();
    const wizard = mountWizard({ bridge: openRouterBridge(), placement: "settings" });
    await wizard.open();
    act(() => {
      useEnduragentStore.setState({
        settingsPorts: {
          credentials: {
            retry: vi.fn(),
            requestDelete: vi.fn(),
            cancelDelete: vi.fn(),
            confirmDelete: vi.fn(),
            setupOpened: vi.fn(),
            openSetup: vi.fn(),
          },
        } as never,
        settings: {
          ...useEnduragentStore.getState().settings,
          credentials: {
            status: "ready",
            entries: [
              {
                credential: "openrouter",
                provider: "OpenRouter",
                kind: "key",
                runtimeState: "active",
              },
            ],
            providerStatuses: [],
            confirmation: null,
            announcement: "",
            recovery: { state: "ready", unverifiedEnvelopes: 0 },
            repairCredential: null,
            recoveryAvailable: false,
            focus: null,
          } as never,
        },
      });
    });
    const remove = document.querySelector<HTMLElement>('[data-setup-delete="openrouter"]');
    expect(remove).toBeEnabled();

    await openLaneMenu(user);
    await user.click(item("free-coach"));
    setFeed(SIGNING_IN);

    expect(bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    const wait = panel("free-coach");
    expect(wait).not.toBeNull();
    expect(wait).toHaveTextContent("Finish signing in to Free Coach with Google in your browser.");
    expect(within(wait as HTMLElement).getByRole("status")).toHaveTextContent(
      "Waiting for browser…",
    );
    expect(
      within(wait as HTMLElement).getByRole("button", { name: "Cancel sign-in" }),
    ).toBeEnabled();
    expect(document.querySelector('[data-setup-trigger="ai"]')).toBeDisabled();
    expect(document.querySelector('[data-setup-delete="openrouter"]')).toBeDisabled();
    expect(panel("api-key")).toBeNull();
    expect(panel("openrouter")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText("Waiting for browser… carries on by itself")).toBeNull();
    wizard.controller.dispose();
  });
});

describe("the AI row tip in Settings (F-02)", () => {
  async function openTip(offered: boolean) {
    const user = userEvent.setup();
    await startOffered(FREE_COACH_SIGNED_OUT, offered);
    const wizard = mountWizard({
      bridge: testBridge(async () => ({ status: "refused", reason: "cancelled" })),
    });
    await wizard.open();
    await user.hover(screen.getByRole("button", { name: "About the AI that powers your coach" }));
    return wizard;
  }

  it("says today's exact lead and body with no Google client ID", async () => {
    const wizard = await openTip(false);
    expect(await screen.findByText("Enduragent has no AI of its own")).toBeInTheDocument();
    expect(
      screen.getByText(
        "It runs on a ChatGPT subscription, a Claude Code sign-in, an OpenRouter sign-in, or an API key you supply. Whichever you pick stays on this Mac.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Free Coach or your own AI")).toBeNull();
    wizard.controller.dispose();
  });

  it("says the Free Coach lead and body when Free Coach is offered", async () => {
    const wizard = await openTip(true);
    expect(await screen.findByText("Free Coach or your own AI")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Sign in with Google for Free Coach, or use ChatGPT, Claude Code, OpenRouter or an API key.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Enduragent has no AI of its own")).toBeNull();
    wizard.controller.dispose();
  });
});
