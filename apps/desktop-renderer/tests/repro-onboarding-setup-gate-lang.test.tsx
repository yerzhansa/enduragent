import { createPhrasebook } from "@enduragent/i18n/messages";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App";
import { createOnboardingController } from "../src/onboarding/controller";
import { createOnboardingViewAdapter } from "../src/state/adapters/onboarding";
import { credentialDrafts } from "../src/state/credential-drafts";
import { useEnduragentStore } from "../src/state/store";
import { FOOTER_NOTE } from "../src/ui/onboarding/copy";
import { OPEN_CHAT } from "./coach-chat-harness";
import { resetOnboardingStore, testBridge } from "./onboarding-harness";

describe("repro onboarding G: Setup card language", () => {
  afterEach(() => {
    resetOnboardingStore();
    vi.restoreAllMocks();
  });

  it("marks the Coach Setup card with the app language, not English", async () => {
    const previousSettings = useEnduragentStore.getState().settings;
    useEnduragentStore.setState({
      coachChat: OPEN_CHAT,
      activeView: "chat",
      settings: { ...previousSettings, language: { status: "ready", value: "de" } },
    });
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    bridge.llmConfiguration.mockResolvedValue({
      schemaVersion: 1,
      catalogRevision: 7,
      providers: [],
      active: null,
    });
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: false,
    }));
    const adapter = createOnboardingViewAdapter({
      publish: (next) => useEnduragentStore.getState().setOnboarding(next),
    });
    const controller = createOnboardingController({
      bridge,
      credentials: credentialDrafts,
      view: adapter.view,
    });
    useEnduragentStore.getState().bindOnboardingActions(controller);
    const phrasebook = await createPhrasebook({ tag: "de", locale: "de-DE" });
    const english = await createPhrasebook({ tag: "en", locale: "en-US" });
    const view = render(<App onReady={() => {}} />);
    await act(async () => controller.open());

    const footerText = (): string =>
      view.container.querySelector('[data-coach-card="setup"] [data-setup-footer]')?.textContent ??
      "";
    const expected = phrasebook.say(FOOTER_NOTE);
    await waitFor(() => {
      expect(footerText()).toBe(expected);
    });
    const footer = footerText();
    expect(footer).not.toBe(english.say(FOOTER_NOTE));
    expect({ footer, lang: document.documentElement.lang }).toEqual({ footer, lang: "de" });
    controller.dispose();
    useEnduragentStore.setState({ settings: previousSettings });
  });
});
