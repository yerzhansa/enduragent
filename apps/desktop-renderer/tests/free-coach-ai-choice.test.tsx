import type { ChatState, FreeCoachView } from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { SetupCard } from "../src/ui/coach-chat/SetupCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import {
  mountWizard,
  panel,
  resetOnboardingStore,
  rowSubtitle,
  testBridge,
  TEST_LLM_CONFIGURATION,
  type TestBridge,
} from "./onboarding-harness";

const WAITING: ChatState["waiting"] = [
  {
    kind: "message",
    submissionId: "m1",
    text: "How should I train this week?",
    attachments: [],
    answersQuestionId: null,
  },
];

const BANNED = /OpenRouter|DeepSeek|model|API|key/u;

let chat: ReturnType<typeof startChatOnScreen>;
let stop: () => void = () => undefined;

function noAiBridge(claude: boolean): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  bridge.llmConfiguration.mockResolvedValue({
    ...TEST_LLM_CONFIGURATION,
    providers: [
      ...TEST_LLM_CONFIGURATION.providers,
      {
        provider: "claude-cli",
        defaultModel: "sonnet",
        models: [{ value: "sonnet", label: "Claude Sonnet" }],
      },
    ],
    active: null,
  });
  bridge.claudeCliStatus.mockResolvedValue(
    claude ? { state: "ready", email: "athlete@example.com" } : { state: "absent-binary" },
  );
  return bridge;
}

function freeCoachBridge(offered: boolean) {
  return {
    freeCoachOffered: vi.fn(async () => offered),
    freeCoachSignIn: vi.fn(() => new Promise<never>(() => undefined)),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
    freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
}

async function mount(input: {
  readonly offered: boolean;
  readonly claude?: boolean;
  readonly waiting?: boolean;
  readonly feed?: FreeCoachView;
}) {
  const freeCoach = freeCoachBridge(input.offered);
  await act(() =>
    chat.show(
      chatState({
        waiting: input.waiting === false ? [] : WAITING,
        sending:
          input.waiting === false ? { kind: "ready", capReachedUsd: null } : { kind: "no-ai" },
        freeCoach: input.feed ?? FREE_COACH_SIGNED_OUT,
      }),
    ),
  );
  await act(async () => {
    stop = startFreeCoach(useEnduragentStore, freeCoach, { record: vi.fn() });
  });
  const wizard = mountWizard({ bridge: noAiBridge(input.claude ?? false), placement: "coach" });
  wizard.rendered.rerender(<SetupCard />);
  await wizard.open();
  return { wizard, freeCoach };
}

function reply(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-coach-card="ai-needed"]');
  if (element === null) throw new Error("ai-needed card not found");
  return element;
}

function variantOf(element: HTMLElement): "default" | "outline" | "ghost" {
  if (element.className.includes("bg-primary")) return "default";
  return element.className.includes("border-input") ? "outline" : "ghost";
}

function buttons(host: HTMLElement): readonly (readonly [string, string])[] {
  return within(host)
    .getAllByRole("button")
    .filter((entry) => entry.dataset.slot !== "info-tooltip-trigger")
    .map((entry) => [entry.textContent ?? "", variantOf(entry)] as const);
}

function options(): readonly string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-coach-ai-option]"),
    (entry) => entry.dataset.coachAiOption ?? "",
  );
}

beforeEach(() => {
  chat = startChatOnScreen();
});

afterEach(() => {
  stop();
  stop = () => undefined;
  chat.close();
  resetOnboardingStore();
  useEnduragentStore.setState({
    freeCoachFlows: FREE_COACH_FLOWS_START,
    freeCoachOwnAiRequested: false,
    activeView: "chat",
  });
  vi.restoreAllMocks();
});

describe("the quick choice with Free Coach (T081)", () => {
  it.each([false, true])(
    "puts Free Coach first as the one main button, then Or use your own AI (Claude Code found: %s)",
    async (claude) => {
      const { wizard } = await mount({ offered: true, claude });
      expect(buttons(reply())).toEqual([
        ["Continue with Google (Free Coach)", "default"],
        ["Sign in free with OpenRouter", "outline"],
        ["Sign in with ChatGPT", "outline"],
        ["More options", "ghost"],
      ]);
      expect(within(reply()).getByText("50 free credits included")).toBeInTheDocument();
      const heading = within(reply()).getByText("Or use your own AI");
      const google = within(reply()).getByRole("button", {
        name: "Continue with Google (Free Coach)",
      });
      expect(
        google.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      wizard.controller.dispose();
    },
  );

  it("never names OpenRouter, DeepSeek, a model, an API or a key on the button or its subtitle (FR-002)", async () => {
    const { wizard } = await mount({ offered: true });
    const choice = document.querySelector<HTMLElement>("[data-free-coach-choice]");
    expect(choice).not.toBeNull();
    expect(choice?.textContent).not.toMatch(BANNED);
    wizard.controller.dispose();
  });

  it("takes the number from starterCredits (FR-006)", async () => {
    const { wizard } = await mount({
      offered: true,
      feed: {
        ...FREE_COACH_SIGNED_OUT,
        catalog: { model: "example/model-a", starterCredits: 30, freeGrants: "open" },
      },
    });
    expect(within(reply()).getByText("30 free credits included")).toBeInTheDocument();
    wizard.controller.dispose();
  });

  it("says free credits are paused this month when the catalog says so (FR-007, US5.1)", async () => {
    const { wizard, freeCoach } = await mount({
      offered: true,
      feed: {
        ...FREE_COACH_SIGNED_OUT,
        catalog: { model: "example/model-a", starterCredits: 30, freeGrants: "paused" },
      },
    });
    expect(within(reply()).getByText("Free credits are paused this month")).toBeInTheDocument();
    const google = within(reply()).getByRole("button", {
      name: "Continue with Google (Free Coach)",
    });
    expect(google).toBeEnabled();
    await userEvent.setup().click(google);
    expect(freeCoach.freeCoachSignIn).toHaveBeenCalledOnce();
    wizard.controller.dispose();
  });

  it("reads the catalog while the AI choice shows (FR-008)", async () => {
    const { wizard, freeCoach } = await mount({ offered: true });
    await waitFor(() => expect(freeCoach.freeCoachReadCatalog).toHaveBeenCalled());
    wizard.controller.dispose();
  });

  it("puts the How Free Coach works tip beside the button (B6-01)", async () => {
    const user = userEvent.setup();
    const { wizard } = await mount({ offered: true });
    const tip = within(reply()).getByRole("button", { name: "How Free Coach works" });
    await user.hover(tip);
    await waitFor(() =>
      expect(
        screen.getByText(
          "Google sign-in opens in your browser, and your chats never go to an Enduragent server.",
        ),
      ).toBeInTheDocument(),
    );
    const content = document.querySelector('[data-slot="info-tooltip-content"]');
    expect(content?.textContent).toBe(
      "Google sign-in opens in your browser, and your chats never go to an Enduragent server.",
    );
    expect(content).toHaveAttribute("aria-label", "How Free Coach works");
    wizard.controller.dispose();
  });

  it("keeps today's exact layout with no Google client ID (SC-007)", async () => {
    const { wizard, freeCoach } = await mount({ offered: false });
    expect(buttons(reply())).toEqual([
      ["Sign in free with OpenRouter", "default"],
      ["Sign in with ChatGPT", "outline"],
      ["More options", "ghost"],
    ]);
    expect(document.querySelector("[data-free-coach-choice]")).toBeNull();
    expect(screen.queryByText("Or use your own AI")).toBeNull();
    expect(freeCoach.freeCoachReadCatalog).not.toHaveBeenCalled();
    wizard.controller.dispose();
  });
});

describe("the full AI picker with Free Coach (T081)", () => {
  it.each([
    [false, ["openrouter", "openai-codex"]],
    [true, ["claude-cli", "openrouter", "openai-codex"]],
  ] as const)(
    "puts Free Coach first and the own lanes under Or use your own AI (Claude Code found: %s)",
    async (claude, lanes) => {
      const user = userEvent.setup();
      const { wizard } = await mount({ offered: true, claude, waiting: false });
      await user.click(screen.getByRole("button", { name: "Choose AI" }));
      await waitFor(() => expect(options()).toEqual(lanes));
      const picker = panel("ai-picker") as HTMLElement;
      const google = within(picker).getByRole("button", {
        name: "Continue with Google (Free Coach)",
      });
      expect(variantOf(google)).toBe("default");
      expect(within(picker).getByText("50 free credits included")).toBeInTheDocument();
      const heading = within(picker).getByText("Or use your own AI");
      expect(
        google.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(picker).queryByText("Recommended")).toBeNull();
      if (claude) expect(within(picker).getByText("Found on this Mac")).toBeInTheDocument();
      const selected = picker.querySelector<HTMLElement>("[data-coach-ai-option][data-selected]");
      const action = within(selected as HTMLElement)
        .getAllByRole("button")
        .find((entry) => entry.dataset.slot !== "info-tooltip-trigger");
      expect(variantOf(action as HTMLElement)).toBe("outline");
      expect(within(picker).getByRole("button", { name: "Use an API key instead" })).toBeEnabled();
      wizard.controller.dispose();
    },
  );

  it("keeps today's picker with OpenRouter recommended and no Google client ID", async () => {
    const user = userEvent.setup();
    const { wizard } = await mount({ offered: false, waiting: false });
    await user.click(screen.getByRole("button", { name: "Choose AI" }));
    await waitFor(() => expect(options()).toEqual(["openrouter", "openai-codex"]));
    const picker = panel("ai-picker") as HTMLElement;
    expect(within(picker).getByText("Recommended")).toBeInTheDocument();
    expect(within(picker).queryByText("Or use your own AI")).toBeNull();
    expect(
      variantOf(within(picker).getByRole("button", { name: "Sign in free with OpenRouter" })),
    ).toBe("default");
    wizard.controller.dispose();
  });

  it("shows the Google wait in the Setup card picker with the own lanes off (B2-02)", async () => {
    const user = userEvent.setup();
    const { wizard, freeCoach } = await mount({ offered: true, waiting: false });
    await user.click(screen.getByRole("button", { name: "Choose AI" }));
    const picker = (): HTMLElement => panel("ai-picker") as HTMLElement;
    await user.click(
      within(picker()).getByRole("button", { name: "Continue with Google (Free Coach)" }),
    );
    expect(freeCoach.freeCoachSignIn).toHaveBeenCalledOnce();
    expect(rowSubtitle("ai")).toBe("Signing in to Google…");
    expect(within(picker()).getByRole("status")).toHaveTextContent("Waiting for browser…");
    expect(within(picker()).getByRole("button", { name: "Cancel sign-in" })).toBeEnabled();
    for (const radio of within(picker()).getAllByRole("radio")) expect(radio).toBeDisabled();
    expect(
      within(picker()).queryByRole("button", { name: "Continue with Google (Free Coach)" }),
    ).toBeNull();
    wizard.controller.dispose();
  });

  it("moves focus to Cancel sign-in when the Google wait starts in the Setup card picker (B2-02)", async () => {
    const user = userEvent.setup();
    const { wizard } = await mount({ offered: true, waiting: false });
    await user.click(screen.getByRole("button", { name: "Choose AI" }));
    const picker = (): HTMLElement => panel("ai-picker") as HTMLElement;
    within(picker()).getByRole("button", { name: "Continue with Google (Free Coach)" }).focus();
    await user.keyboard("{Enter}");

    const cancel = within(picker()).getByRole("button", { name: "Cancel sign-in" });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(cancel).toBeEnabled();
    wizard.controller.dispose();
  });
});
