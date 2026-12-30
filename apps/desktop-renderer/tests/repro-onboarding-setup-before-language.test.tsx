import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../src/app/Shell";
import { createLanguageSettingsController } from "../src/settings/language-controller";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import { OPEN_CHAT } from "./coach-chat-harness";
import { renderWithLanguage } from "./language-harness";
import { READY_ONBOARDING } from "./onboarding-fixture";

const NO_AI_ONBOARDING = Object.freeze({
  ...READY_ONBOARDING,
  readiness: Object.freeze({ provider: false, trainingData: false }),
});

function shellKind(): string | null | undefined {
  return document.querySelector("[data-shell]")?.getAttribute("data-shell");
}

function setupShown(): boolean {
  return document.querySelector('[data-coach-card="setup"]') !== null;
}

describe("repro onboarding G6a: Setup before the language screen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useEnduragentStore.setState({
      coachChat: OPEN_CHAT,
      onboarding: CLOSED_ONBOARDING,
      onboardingActions: null,
      settings: EMPTY_SETTINGS_SURFACE,
      settingsPorts: null,
    });
  });

  it("does not show Setup while it is still unknown whether the language screen is needed", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk"]);
    let answer!: (value: { value: null }) => void;
    const call = vi.fn(
      () =>
        new Promise<{ value: null }>((resolve) => {
          answer = resolve;
        }),
    );
    const language = createLanguageSettingsController({
      clients: { getClient: async () => ({ call }) as never },
      view: { render: (next) => useEnduragentStore.getState().patchSettings({ language: next }) },
    });
    useEnduragentStore.setState({
      coachChat: OPEN_CHAT,
      activeView: "chat",
      onboarding: NO_AI_ONBOARDING,
      settingsPorts: { language: { set: vi.fn() } } as never,
    });
    void language.start();
    await renderWithLanguage(<Shell onReady={() => {}} />);
    await act(async () => Promise.resolve());

    const whileLoading = {
      language: useEnduragentStore.getState().settings.language.status,
      shell: shellKind(),
      setupShown: setupShown(),
    };
    await act(async () => answer({ value: null }));
    const afterRead = { shell: shellKind(), setupShown: setupShown() };

    expect({ whileLoading, afterRead }).toEqual({
      whileLoading: {
        language: "loading",
        shell: "unknown",
        setupShown: false,
      },
      afterRead: { shell: "language", setupShown: false },
    });
    language.dispose();
  });

  it("shows Setup once the language read resolves to a saved preference or becomes unavailable", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk"]);
    useEnduragentStore.setState({
      coachChat: OPEN_CHAT,
      activeView: "chat",
      onboarding: NO_AI_ONBOARDING,
      settings: { ...EMPTY_SETTINGS_SURFACE, language: { status: "loading", value: null } },
      settingsPorts: { language: { set: vi.fn() } } as never,
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(shellKind()).toBe("unknown");
    expect(setupShown()).toBe(false);

    await act(async () => {
      useEnduragentStore
        .getState()
        .patchSettings({ language: { status: "unavailable", value: null } });
    });
    expect(shellKind()).toBe("app");
    expect(setupShown()).toBe(true);
  });

  it("keeps Setup shown when a saved language is already known during a refresh", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk"]);
    let answerRefresh!: (value: { value: "de" }) => void;
    let calls = 0;
    const call = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ value: "de" as const });
      return new Promise<{ value: "de" }>((resolve) => {
        answerRefresh = resolve;
      });
    });
    const language = createLanguageSettingsController({
      clients: { getClient: async () => ({ call }) as never },
      view: { render: (next) => useEnduragentStore.getState().patchSettings({ language: next }) },
    });
    useEnduragentStore.setState({
      coachChat: OPEN_CHAT,
      activeView: "chat",
      onboarding: NO_AI_ONBOARDING,
      settingsPorts: { language: { set: vi.fn() } } as never,
    });
    await language.start();
    await renderWithLanguage(<Shell onReady={() => {}} />);

    const refreshPromise = language.refresh();
    await act(async () => Promise.resolve());

    expect(useEnduragentStore.getState().settings.language).toEqual({
      status: "ready",
      value: "de",
    });
    expect(shellKind()).toBe("app");
    expect(setupShown()).toBe(true);

    await act(async () => {
      answerRefresh({ value: "de" });
      await refreshPromise;
    });
    expect(shellKind()).toBe("app");
    expect(setupShown()).toBe(true);
    language.dispose();
  });

  it("shows Setup immediately when the OS language is already supported", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
    useEnduragentStore.setState({
      coachChat: OPEN_CHAT,
      activeView: "chat",
      onboarding: NO_AI_ONBOARDING,
      settings: { ...EMPTY_SETTINGS_SURFACE, language: { status: "loading", value: null } },
      settingsPorts: { language: { set: vi.fn() } } as never,
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(shellKind()).toBe("app");
    expect(setupShown()).toBe(true);
  });
});
