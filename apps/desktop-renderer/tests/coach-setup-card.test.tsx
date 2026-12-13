import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OnboardingSurfaceState } from "../src/onboarding/controller";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import {
  coachSetup,
  intervalsConnectedNow,
  READY_ONBOARDING,
  RIDES_CHIP_DISMISSED_KEY,
} from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { OPEN_CHAT } from "./coach-chat-harness";
import { CoachSetupCard } from "../src/ui/onboarding/CoachSetupCard";
import { renderLocalized } from "./language-harness";
import {
  CoachSetupHost,
  mountWizard,
  panel,
  resetOnboardingStore,
  testBridge,
  TEST_LLM_CONFIGURATION,
  type TestBridge,
} from "./onboarding-harness";

function noAiBridge(): TestBridge {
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
  bridge.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
  return bridge;
}

function card(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-coach-card="setup"]');
  if (element === null) throw new Error("Setup card not found");
  return element;
}

function options(): readonly string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-coach-ai-option]"),
    (entry) => entry.dataset.coachAiOption ?? "",
  );
}

function chooseAiButtons(): readonly HTMLElement[] {
  return within(card()).queryAllByRole("button", { name: "Choose AI" });
}

describe("Coach Setup card", () => {
  afterEach(() => {
    resetOnboardingStore();
    useEnduragentStore.setState({
      activeView: "chat",
      usage: USAGE_SURFACE_START,
      privacyFocusRequested: false,
    });
    vi.restoreAllMocks();
  });

  it("shows the Board 1 rows with one place to choose an AI", async () => {
    const wizard = mountWizard({ bridge: noAiBridge(), placement: "coach" });
    await wizard.open();

    expect(within(card()).getByText("Set up your coach")).toBeInTheDocument();
    expect(within(card()).getByText("Connect an AI to get coach replies")).toBeInTheDocument();
    expect(within(card()).getByText("Coach AI")).toBeInTheDocument();
    expect(
      within(card()).getByText(
        "Choose the AI that writes your coach’s replies, including a free option.",
      ),
    ).toBeInTheDocument();
    expect(within(card()).getByText("Training data")).toBeInTheDocument();
    expect(within(card()).getByText("Optional")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "Connect intervals.icu" })).toBeEnabled();
    expect(within(card()).getByRole("button", { name: "Import ride files" })).toBeEnabled();
    expect(chooseAiButtons()).toHaveLength(1);
    expect(document.querySelector('[data-setup-row="telegram"]')).toBeNull();
    expect(document.querySelector("[data-setup-readiness]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start coaching" })).toBeNull();
    wizard.controller.dispose();
  });

  it("opens the picker in the AI row with OpenRouter recommended when Claude Code is not found", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();
    expect(bridge.claudeCliStatus).not.toHaveBeenCalled();

    await user.click(chooseAiButtons()[0] as HTMLElement);

    expect(bridge.claudeCliStatus).toHaveBeenCalledOnce();
    expect(panel("ai-picker")).not.toBeNull();
    expect(within(panel("ai-picker") as HTMLElement).getByText("Choose your coach’s AI"));
    expect(options()).toEqual(["openrouter", "openai-codex"]);
    const openRouter = document.querySelector<HTMLElement>('[data-coach-ai-option="openrouter"]');
    expect(within(openRouter as HTMLElement).getByRole("radio")).toBeChecked();
    expect(within(openRouter as HTMLElement).getByText("Recommended")).toBeInTheDocument();
    expect(
      within(openRouter as HTMLElement).getByRole("button", {
        name: "Sign in free with OpenRouter",
      }),
    ).toBeEnabled();
    expect(chooseAiButtons(), "the row hides Choose AI while its picker is open").toHaveLength(0);

    await user.click(
      within(panel("ai-picker") as HTMLElement).getByRole("button", { name: "Cancel" }),
    );

    expect(panel("ai-picker")).toBeNull();
    expect(chooseAiButtons()).toHaveLength(1);
    wizard.controller.dispose();
  });

  it("puts Claude Code first and preselects it when the CLI is found on this Mac", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.claudeCliStatus.mockResolvedValue({ state: "ready", email: "athlete@example.test" });
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();

    await user.click(chooseAiButtons()[0] as HTMLElement);

    await waitFor(() => {
      expect(options()).toEqual(["claude-cli", "openrouter", "openai-codex"]);
    });
    const claude = document.querySelector<HTMLElement>('[data-coach-ai-option="claude-cli"]');
    expect(within(claude as HTMLElement).getByRole("radio")).toBeChecked();
    expect(within(claude as HTMLElement).getByText("Found on this Mac")).toBeInTheDocument();
    expect(within(claude as HTMLElement).getByRole("button", { name: "Use Claude Code" }));
    expect(screen.queryByText("Recommended")).toBeNull();
    wizard.controller.dispose();
  });

  it("keeps the athlete's choice when Claude Code is found after they picked", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    let found!: () => void;
    bridge.claudeCliStatus.mockImplementation(
      () =>
        new Promise((resolve) => {
          found = () => resolve({ state: "ready" });
        }),
    );
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();
    await user.click(chooseAiButtons()[0] as HTMLElement);

    await user.click(screen.getByRole("radio", { name: /ChatGPT/u }));
    await act(async () => found());

    await waitFor(() => {
      expect(options()).toEqual(["claude-cli", "openrouter", "openai-codex"]);
    });
    expect(screen.getByRole("radio", { name: /ChatGPT/u })).toBeChecked();
    wizard.controller.dispose();
  });

  it("leaves focus where the athlete put it when Claude Code is found later", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    let found!: () => void;
    bridge.claudeCliStatus.mockImplementation(
      () =>
        new Promise((resolve) => {
          found = () => resolve({ state: "ready" });
        }),
    );
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();
    await user.click(chooseAiButtons()[0] as HTMLElement);
    const elsewhere = document.createElement("textarea");
    document.body.append(elsewhere);
    elsewhere.focus();

    await act(async () => found());

    await waitFor(() => {
      expect(options()[0]).toBe("claude-cli");
    });
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
    wizard.controller.dispose();
  });

  it("swaps the picker for the sign-in in progress, so only one sign-in can start", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(() => new Promise(() => undefined));
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();

    await user.click(chooseAiButtons()[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Sign in free with OpenRouter" }));

    await waitFor(() => {
      expect(bridge.openRouterSignIn).toHaveBeenCalledOnce();
      expect(document.querySelector('[data-openrouter-state="waiting"]')).not.toBeNull();
    });
    expect(panel("ai-picker")).toBeNull();
    expect(chooseAiButtons()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Sign in free with OpenRouter" })).toBeNull();
    expect(coachSetup(useEnduragentStore.getState()).chooser).toBeNull();
    wizard.controller.dispose();
  });

  it("moves focus into the picker and back to Choose AI on Cancel", async () => {
    const user = userEvent.setup();
    const wizard = mountWizard({ bridge: noAiBridge(), placement: "coach" });
    await wizard.open();

    await user.click(chooseAiButtons()[0] as HTMLElement);
    expect(document.activeElement).toBe(
      document.querySelector('[data-coach-ai-option="openrouter"] input[type="radio"]'),
    );

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(document.activeElement).toBe(chooseAiButtons()[0]);
    wizard.controller.dispose();
  });

  it("keeps a running sign-in on screen after leaving Coach and coming back", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(() => new Promise(() => undefined));
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();
    await user.click(chooseAiButtons()[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Sign in free with OpenRouter" }));
    await waitFor(() => {
      expect(document.querySelector('[data-openrouter-state="waiting"]')).not.toBeNull();
    });

    wizard.rendered.rerender(<></>);
    expect(document.querySelector('[data-coach-card="setup"]')).toBeNull();
    wizard.rendered.rerender(<CoachSetupHost />);

    expect(document.querySelector('[data-openrouter-state="waiting"]')).not.toBeNull();
    expect(chooseAiButtons()).toHaveLength(0);
    wizard.controller.dispose();
  });

  it("offers Retry in the card when a later setup refresh fails", () => {
    useEnduragentStore.setState({
      onboarding: {
        ...READY_ONBOARDING,
        open: true,
        loadUnavailable: true,
        readiness: { provider: false, trainingData: false },
      },
    });
    const view = coachSetup(useEnduragentStore.getState()).setupCard;
    if (view === null) throw new TypeError("Setup card missing");
    renderLocalized(<CoachSetupCard view={view} />);

    expect(within(card()).getByRole("button", { name: "Retry setup status" })).toBeInTheDocument();
    expect(card().querySelector('[data-setup-row="ai"]')).not.toBeNull();
  });

  it("opens the API key panel with Coach-suffixed ids from the quiet link", async () => {
    const user = userEvent.setup();
    const wizard = mountWizard({ bridge: noAiBridge(), placement: "coach" });
    await wizard.open();

    await user.click(chooseAiButtons()[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Use an API key instead" }));

    const apiKey = panel("api-key");
    expect(apiKey).not.toBeNull();
    expect(apiKey?.querySelector("#onboarding-llm-provider-coach")).not.toBeNull();
    expect(document.querySelector("#onboarding-llm-provider-settings")).toBeNull();
    expect(document.querySelector("#onboarding-llm-provider")).toBeNull();
    wizard.controller.dispose();
  });

  it("shows the footer usage line when sharing is active and opens Settings Privacy from its link", async () => {
    const user = userEvent.setup();
    useEnduragentStore.setState({
      activeView: "chat",
      usage: {
        view: { canSend: true, sharing: true, lock: null, checkInOffBy: null },
        busy: false,
      },
      privacyFocusRequested: false,
    });
    const wizard = mountWizard({ bridge: noAiBridge(), placement: "coach" });
    await wizard.open();

    const line = card().querySelector<HTMLElement>('[data-usage-notice="setup-line"]');
    expect(line).not.toBeNull();
    expect(line).toHaveTextContent(
      "Enduragent shares anonymous usage data, never your messages, Plan, rides or keys. What we send · Turn off in Settings",
    );
    const details = within(line as HTMLElement).getByRole("link", { name: "What we send" });
    expect(details).toHaveAttribute("href", "https://enduragent.icu/privacy.html");
    expect(details).toHaveAttribute("target", "_blank");

    await user.click(
      within(line as HTMLElement).getByRole("button", { name: "Turn off in Settings" }),
    );
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(useEnduragentStore.getState().privacyFocusRequested).toBe(true);
    wizard.controller.dispose();
  });

  it("hides the footer usage line when sharing is off, locked, or cannot send", async () => {
    const wizard = mountWizard({ bridge: noAiBridge(), placement: "coach" });
    await wizard.open();
    for (const view of [
      null,
      { canSend: false, sharing: true, lock: null, checkInOffBy: null },
      { canSend: true, sharing: false, lock: null, checkInOffBy: null },
      {
        canSend: true,
        sharing: true,
        lock: { kind: "variable" as const, variable: "DO_NOT_TRACK=1" },
        checkInOffBy: null,
      },
    ]) {
      act(() => {
        useEnduragentStore.setState({ usage: { view, busy: false } });
      });
      expect(card().querySelector('[data-usage-notice="setup-line"]')).toBeNull();
    }
    wizard.controller.dispose();
  });
});

describe("Coach timeline setup surfaces", () => {
  const noAi: OnboardingSurfaceState = {
    ...READY_ONBOARDING,
    open: true,
    readiness: { provider: false, trainingData: false },
  };

  function setOnboarding(next: OnboardingSurfaceState): void {
    act(() => {
      useEnduragentStore.getState().setOnboarding(next);
    });
  }

  afterEach(() => {
    globalThis.localStorage.removeItem(RIDES_CHIP_DISMISSED_KEY);
    resetOnboardingStore();
    useEnduragentStore.setState({
      coachChat: EMPTY_CHAT,
      coachSetupConnectedAt: { ai: null, training: null },
      ridesChipDismissed: false,
    });
  });

  it("never shows the Setup card and the rides chip together", () => {
    useEnduragentStore.setState({
      activeView: "chat",
      coachChat: OPEN_CHAT,
      onboarding: noAi,
      ridesChipDismissed: false,
    });
    renderLocalized(<ChatView />);
    expect(document.querySelector('[data-coach-card="setup"]')).not.toBeNull();
    expect(document.querySelector('[data-coach-card="rides-chip"]')).toBeNull();

    setOnboarding({
      ...noAi,
      configuration: { ...TEST_LLM_CONFIGURATION, active: TEST_LLM_CONFIGURATION.active },
      readiness: { provider: true, trainingData: false },
    });

    expect(document.querySelector('[data-coach-card="setup"]')).toBeNull();
    expect(document.querySelector('[data-coach-card="rides-chip"]')).not.toBeNull();
    expect(screen.getByText("Coach AI connected: ChatGPT")).toBeInTheDocument();
  });

  it("brings back only the missing row when the AI is disconnected", () => {
    useEnduragentStore.setState({
      activeView: "chat",
      coachChat: OPEN_CHAT,
      onboarding: { ...READY_ONBOARDING, open: true },
    });
    renderLocalized(<ChatView />);
    expect(document.querySelector('[data-coach-card="setup"]')).toBeNull();

    setOnboarding({
      ...READY_ONBOARDING,
      open: true,
      readiness: { provider: false, trainingData: true },
    });

    expect(
      document.querySelector('[data-coach-card="setup"] [data-setup-row="ai"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-coach-card="setup"] [data-setup-row="training"]'),
    ).toBeNull();
  });

  it("brings the rides chip back when training data is disconnected", () => {
    useEnduragentStore.setState({
      activeView: "chat",
      coachChat: OPEN_CHAT,
      onboarding: { ...READY_ONBOARDING, open: true },
      ridesChipDismissed: true,
    });
    renderLocalized(<ChatView />);

    setOnboarding({
      ...READY_ONBOARDING,
      open: true,
      readiness: { provider: true, trainingData: false },
    });

    expect(document.querySelector('[data-coach-card="rides-chip"]')).not.toBeNull();
  });

  it("drops the setup receipts when conversation history is deleted", () => {
    useEnduragentStore.setState({
      activeView: "chat",
      coachChat: OPEN_CHAT,
      onboarding: noAi,
    });
    renderLocalized(<ChatView />);
    setOnboarding({
      ...noAi,
      configuration: { ...TEST_LLM_CONFIGURATION, active: TEST_LLM_CONFIGURATION.active },
      readiness: { provider: true, trainingData: true },
    });
    expect(document.querySelector('[data-coach-card-receipt="setup-ai"]')).not.toBeNull();
    expect(document.querySelector('[data-coach-card-receipt="setup-training"]')).not.toBeNull();

    act(() => {
      useEnduragentStore.getState().forgetCoachSetupReceipts();
    });

    expect(document.querySelector('[data-coach-card-receipt^="setup-"]')).toBeNull();
  });

  it("dismisses the rides chip and remembers it", async () => {
    const user = userEvent.setup();
    useEnduragentStore.setState({
      activeView: "chat",
      coachChat: OPEN_CHAT,
      onboarding: {
        ...READY_ONBOARDING,
        open: true,
        readiness: { provider: true, trainingData: false },
      },
      ridesChipDismissed: false,
    });
    renderLocalized(<ChatView />);

    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(document.querySelector('[data-coach-card="rides-chip"]')).toBeNull();
    expect(globalThis.localStorage.getItem(RIDES_CHIP_DISMISSED_KEY)).toBe("1");
  });
});

describe("setup decisions outside the card", () => {
  it("starts the first sync only when an intervals.icu sign-in becomes active", () => {
    const withRides = (intervals: boolean): OnboardingSurfaceState => ({
      ...READY_ONBOARDING,
      wizard: {
        ...READY_ONBOARDING.wizard,
        credentialStatus: {
          ...READY_ONBOARDING.wizard.credentialStatus,
          "intervals-icu": intervals ? "configured" : "missing",
        },
        credentialRuntimeStatus: {
          ...READY_ONBOARDING.wizard.credentialRuntimeStatus,
          "intervals-icu": intervals ? "active" : null,
        },
      },
    });
    expect(intervalsConnectedNow(withRides(false), withRides(true))).toBe(true);
    expect(intervalsConnectedNow(withRides(true), withRides(true))).toBe(false);
    expect(intervalsConnectedNow(READY_ONBOARDING, withRides(false))).toBe(false);
  });
});
