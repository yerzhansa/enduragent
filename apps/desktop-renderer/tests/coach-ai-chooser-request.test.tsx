import { act, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT_SURFACE } from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { renderLocalized as render } from "./language-harness";
import {
  CoachSetupHost,
  mountWizard,
  panel,
  resetOnboardingStore,
  rowSubtitle,
  testBridge,
  TEST_LLM_CONFIGURATION,
  type TestBridge,
} from "./onboarding-harness";

function noAiBridge(): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  bridge.llmConfiguration.mockResolvedValue({ ...TEST_LLM_CONFIGURATION, active: null });
  bridge.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
  return bridge;
}

function coachSetupCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>('[data-coach-card="setup"]');
  if (card === null) throw new Error("Coach Setup card not found");
  return card;
}

async function loadNoAiSetup() {
  const wizard = mountWizard({
    bridge: noAiBridge(),
    placement: "coach",
    createOperationId: () => "op-1",
  });
  await wizard.open();
  return wizard;
}

function chooseAiFromActivityReview(): void {
  act(() => {
    useEnduragentStore.setState({ activeView: "activity-review" });
    useEnduragentStore.getState().requestCoachAiChooser();
  });
}

describe("Choose AI from another page opens the one place to choose an AI", () => {
  afterEach(() => {
    resetOnboardingStore();
    useEnduragentStore.setState({
      activeView: "chat",
      chat: EMPTY_CHAT_SURFACE,
      coachAiPickerRequested: false,
    });
    vi.restoreAllMocks();
  });

  it("lands in Coach with the Setup card's AI picker open, even though the card mounts after the request", async () => {
    const wizard = await loadNoAiSetup();
    wizard.rendered.unmount();
    expect(panel("ai-picker")).toBeNull();

    chooseAiFromActivityReview();
    expect(useEnduragentStore.getState().activeView).toBe("chat");
    render(<CoachSetupHost />);

    expect(panel("ai-picker")).not.toBeNull();
    expect(useEnduragentStore.getState().coachAiPickerRequested).toBe(false);
    wizard.controller.dispose();
  });

  it("opens the picker in a Setup card that is already on screen and moves focus into it", async () => {
    const wizard = await loadNoAiSetup();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    act(() => useEnduragentStore.getState().requestCoachAiChooser());

    const picker = panel("ai-picker");
    expect(picker).not.toBeNull();
    expect(picker?.contains(document.activeElement)).toBe(true);
    elsewhere.remove();
    expect(useEnduragentStore.getState().coachAiPickerRequested).toBe(false);
    wizard.controller.dispose();
  });

  it("OnePlaceToChooseAI: with a message waiting, lands in Coach and leaves the choice to the reply below", async () => {
    useEnduragentStore.setState({
      chat: {
        ...EMPTY_CHAT_SURFACE,
        queued: [{ id: "queued-1", text: "Hi", command: false, restored: false }],
        queueHold: { kind: "no-ai" },
      },
    });
    const wizard = await loadNoAiSetup();
    wizard.rendered.unmount();

    chooseAiFromActivityReview();
    expect(useEnduragentStore.getState().activeView).toBe("chat");
    expect(useEnduragentStore.getState().coachAiPickerRequested).toBe(false);
    render(<CoachSetupHost />);

    expect(panel("ai-picker")).toBeNull();
    expect(rowSubtitle("ai")).toBe("Choose one in the reply below.");
    expect(within(coachSetupCard()).queryByRole("button", { name: "Choose AI" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use an API key instead" })).toBeNull();
    wizard.controller.dispose();
  });
});
