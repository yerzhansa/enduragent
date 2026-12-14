import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  onboardingStatusRetryDelayMs,
  ONBOARDING_STATUS_COLD_START_TIMEOUT_MS,
  ONBOARDING_STATUS_LOAD_ATTEMPTS,
  ONBOARDING_STATUS_RETRY_BASE_DELAY_MS,
} from "../src/onboarding/status-read";
import { coachSetup, setupReady, setupStatus } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { SettingsSetupPanel } from "../src/ui/onboarding/SettingsSetupPanel";
import {
  control,
  mountWizard,
  readyTelegramSettings,
  resetOnboardingStore,
  rowState,
  setTelegramSettings,
  testBridge,
} from "./onboarding-harness";

const COLD_START_WINDOW_MS =
  ONBOARDING_STATUS_COLD_START_TIMEOUT_MS * ONBOARDING_STATUS_LOAD_ATTEMPTS +
  Array.from({ length: ONBOARDING_STATUS_LOAD_ATTEMPTS }, (_unused, attempt) =>
    onboardingStatusRetryDelayMs(attempt),
  ).reduce((total, delay) => total + delay, 0);

function coachSetupCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-coach-card="setup"]');
}

describe("authoritative setup readiness", () => {
  afterEach(() => resetOnboardingStore());

  it("accepts durable local rides without a training credential", async () => {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const wizard = mountWizard({ bridge });

    await wizard.open();

    expect(document.querySelector('[data-setup-row="injury-status"]')).toBeNull();
    expect(useEnduragentStore.getState().onboarding.readiness).toEqual({
      provider: true,
      trainingData: true,
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    expect(rowState("ai")).toBe("ready");
    expect(rowState("training")).toBe("ready");
    expect(coachSetup(useEnduragentStore.getState())).toMatchObject({
      setupCard: null,
      ridesChip: false,
    });
    wizard.controller.dispose();
  });

  it.each([
    { providerReady: true, durableTrainingData: true },
    { providerReady: true, durableTrainingData: false },
    { providerReady: false, durableTrainingData: true },
    { providerReady: false, durableTrainingData: false },
  ])(
    "re-evaluates retained training data after an Intervals deletion refresh when provider ready is $providerReady and durable data is $durableTrainingData",
    async ({ providerReady, durableTrainingData }) => {
      const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
      bridge.chatGptStatus.mockResolvedValue({
        state: providerReady ? "configured" : "absent",
        runtimeReady: providerReady,
      });
      bridge.credentialStatuses
        .mockResolvedValueOnce([
          { slot: "intervals-icu", state: "configured", runtimeState: "active" },
        ])
        .mockResolvedValueOnce([]);
      bridge.getSetupStatus = vi
        .fn()
        .mockResolvedValueOnce({
          schemaVersion: 1 as const,
          durableTrainingData: false,
        })
        .mockResolvedValueOnce({
          schemaVersion: 1 as const,
          durableTrainingData,
        });
      const wizard = mountWizard({ bridge });
      await wizard.open();

      expect(useEnduragentStore.getState().onboarding.readiness.trainingData).toBe(true);
      expect(rowState("ai")).toBe(providerReady ? "ready" : "pending");
      expect(rowState("training")).toBe("ready");

      await act(async () => wizard.controller.refresh());

      expect(
        useEnduragentStore
          .getState()
          .onboarding.statuses.some((status) => status.slot === "intervals-icu"),
      ).toBe(false);
      expect(useEnduragentStore.getState().onboarding.readiness.trainingData).toBe(
        durableTrainingData,
      );
      expect(setupReady(useEnduragentStore.getState())).toBe(providerReady);
      expect(rowState("ai")).toBe(providerReady ? "ready" : "pending");
      expect(rowState("training")).toBe(durableTrainingData ? "ready" : "pending");
      expect(coachSetup(useEnduragentStore.getState())).toMatchObject({
        setupCard: providerReady ? null : { status: "loaded", trainingRow: !durableTrainingData },
        ridesChip: providerReady && !durableTrainingData,
      });
      wizard.controller.dispose();
    },
  );

  it("fails closed while the durable setup read is still loading", async () => {
    let resolve!: (value: { schemaVersion: 1; durableTrainingData: boolean }) => void;
    const pending = new Promise<{
      schemaVersion: 1;
      durableTrainingData: boolean;
    }>((settle) => {
      resolve = settle;
    });
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => pending);
    const wizard = mountWizard({ bridge });

    let opening!: Promise<void>;
    act(() => {
      opening = wizard.controller.open();
    });
    expect(useEnduragentStore.getState().onboarding.loading).toBe(true);
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    resolve({ schemaVersion: 1, durableTrainingData: true });
    await act(async () => opening);
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    wizard.controller.dispose();
  });

  it("keeps Chat readiness and the Coach view unchanged while Telegram is deleted", async () => {
    const configuredTelegram = {
      channel: { desiredState: "disabled" as const, state: "disabled" as const },
      bot: { state: "ready" as const, username: "synthetic_coach_bot" },
      pairing: { state: "unpaired" as const },
      credentialConfigured: true,
      gapWarning: { state: "clear" as const },
    };
    const unconfiguredTelegram = {
      channel: { desiredState: "disabled" as const, state: "disabled" as const },
      bot: { state: "unconfigured" as const },
      pairing: { state: "unpaired" as const },
      credentialConfigured: false,
      gapWarning: { state: "clear" as const },
    };
    setTelegramSettings(readyTelegramSettings(configuredTelegram));
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();

    act(() => {
      const telegram = readyTelegramSettings(configuredTelegram);
      useEnduragentStore.setState({
        settings: {
          ...useEnduragentStore.getState().settings,
          telegram: { ...telegram, status: "working", operation: "remove" },
          savingOwners: ["telegram"],
        },
      });
    });
    expect(useEnduragentStore.getState().onboarding.readiness).toEqual({
      provider: true,
      trainingData: true,
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    expect(coachSetup(useEnduragentStore.getState()).setupCard).toBeNull();
    expect(coachSetupCard()).toBeNull();

    act(() => {
      useEnduragentStore.setState({
        settings: {
          ...useEnduragentStore.getState().settings,
          telegram: readyTelegramSettings(unconfiguredTelegram),
          savingOwners: [],
        },
      });
    });
    await act(async () => wizard.controller.refresh());
    expect(useEnduragentStore.getState().onboarding.readiness).toEqual({
      provider: true,
      trainingData: true,
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    expect(coachSetupCard()).toBeNull();

    act(() => {
      useEnduragentStore.setState({
        settings: { ...useEnduragentStore.getState().settings, savingOwners: ["telegram"] },
      });
    });
    wizard.rendered.rerender(<SettingsSetupPanel />);
    expect(document.querySelector('[data-setup-host="settings"]')).not.toBeNull();
    expect(document.querySelector('[data-setup-row="telegram"]')).toBeNull();
    expect(screen.queryByText("Your training data stays on this Mac.")).toBeNull();
    expect(document.querySelector('[data-setup-trigger="ai"]')).toBeDisabled();
    expect(document.querySelector('[data-setup-trigger="training"]')).toBeDisabled();
    wizard.controller.dispose();
  });

  it("keeps setup controls inert and committed Chat readiness while status refreshes", async () => {
    let resolveRefresh!: (value: { schemaVersion: 1; durableTrainingData: boolean }) => void;
    const refresh = new Promise<{
      schemaVersion: 1;
      durableTrainingData: boolean;
    }>((settle) => {
      resolveRefresh = settle;
    });
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    const getSetupStatus = vi
      .fn()
      .mockResolvedValueOnce({
        schemaVersion: 1 as const,
        durableTrainingData: true,
      })
      .mockImplementationOnce(async () => refresh);
    bridge.getSetupStatus = getSetupStatus;
    const wizard = mountWizard({ bridge });
    await wizard.open();

    let refreshing!: Promise<void>;
    act(() => {
      refreshing = wizard.controller.refresh();
    });

    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    expect(rowState("ai")).toBe("ready");
    expect(rowState("training")).toBe("ready");
    expect(control<HTMLButtonElement>("setup-panel-title").closest("section")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(document.querySelector<HTMLButtonElement>('[data-setup-trigger="ai"]')).toBeDisabled();
    expect(
      document.querySelector<HTMLButtonElement>('[data-setup-trigger="training"]'),
    ).toBeDisabled();

    resolveRefresh({ schemaVersion: 1, durableTrainingData: true });
    await act(async () => refreshing);
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    wizard.controller.dispose();
  });

  it("keeps committed Chat readiness when a status refresh becomes unavailable", async () => {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const wizard = mountWizard({ bridge });
    await wizard.open();
    bridge.llmConfiguration.mockRejectedValueOnce(new TypeError("synthetic catalogue failure"));

    await act(async () => wizard.controller.refresh());

    expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(true);
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    wizard.controller.dispose();
  });

  it("retries a cold start before it calls setup status unavailable, and recovers through Retry", async () => {
    vi.useFakeTimers();
    try {
      const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
      let setupReadFails = true;
      bridge.getSetupStatus = vi.fn(async () => {
        if (setupReadFails) throw new TypeError("synthetic setup read failure");
        return { schemaVersion: 1 as const, durableTrainingData: true };
      });
      const wizard = mountWizard({ bridge, placement: "coach" });

      await act(async () => {
        const opening = wizard.controller.open();
        await vi.advanceTimersByTimeAsync(COLD_START_WINDOW_MS);
        await opening;
      });

      expect(bridge.getSetupStatus).toHaveBeenCalledTimes(ONBOARDING_STATUS_LOAD_ATTEMPTS);
      expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(true);
      expect(setupReady(useEnduragentStore.getState())).toBe(false);
      expect(setupStatus(useEnduragentStore.getState())).toBe("unavailable");
      const card = coachSetupCard();
      expect(card).not.toBeNull();
      expect(card).toHaveTextContent(
        "Setup status couldn’t be loaded. Check that Enduragent is running, then try again.",
      );
      expect(screen.getByRole("button", { name: "Retry setup status" })).toBeEnabled();
      expect(document.querySelector("[data-setup-card]")).toBeNull();
      expect(document.querySelector("[data-setup-row]")).toBeNull();
      expect(document.querySelector('[data-setup-trigger="ai"]')).toBeNull();
      expect(document.querySelector('[data-setup-trigger="training"]')).toBeNull();
      expect(screen.queryByText("Loading saved credentials…")).toBeNull();

      wizard.rendered.rerender(<SettingsSetupPanel />);

      expect(document.querySelector("[data-setup-card]")).not.toBeNull();
      expect(document.querySelector('[data-setup-trigger="ai"]')).toBeNull();
      expect(document.querySelector('[data-setup-trigger="training"]')).toBeNull();

      setupReadFails = false;
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Retry setup status" }));
        await vi.advanceTimersByTimeAsync(COLD_START_WINDOW_MS);
      });

      expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(false);
      expect(setupReady(useEnduragentStore.getState())).toBe(true);
      expect(bridge.getSetupStatus).toHaveBeenCalledTimes(ONBOARDING_STATUS_LOAD_ATTEMPTS + 1);
      expect(screen.queryByRole("button", { name: "Retry setup status" })).toBeNull();
      expect(document.querySelector<HTMLButtonElement>('[data-setup-trigger="ai"]')).toBeEnabled();
      expect(
        document.querySelector<HTMLButtonElement>('[data-setup-trigger="training"]'),
      ).toBeEnabled();
      wizard.controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reaches the configured state with no user input when the daemon answers late", async () => {
    vi.useFakeTimers();
    try {
      const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
      let daemonStarting = true;
      const getSetupStatus = vi.fn(async () => {
        if (daemonStarting) throw new TypeError("coach daemon is still starting");
        return { schemaVersion: 1 as const, durableTrainingData: true };
      });
      bridge.getSetupStatus = getSetupStatus;
      const wizard = mountWizard({ bridge, placement: "coach" });

      const opening = act(async () => {
        await wizard.controller.open();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ONBOARDING_STATUS_RETRY_BASE_DELAY_MS);
      });

      expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(false);
      expect(setupStatus(useEnduragentStore.getState())).toBe("checking");
      expect(coachSetupCard(), "a saved AI never flashes a Setup card while checking").toBeNull();
      expect(document.querySelector('[data-setup-trigger="ai"]')).toBeNull();

      daemonStarting = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(COLD_START_WINDOW_MS);
      });
      await opening;

      expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(false);
      expect(setupReady(useEnduragentStore.getState())).toBe(true);
      expect(setupStatus(useEnduragentStore.getState())).toBe("loaded");
      expect(coachSetupCard()).toBeNull();
      expect(screen.queryByRole("button", { name: "Retry setup status" })).toBeNull();
      expect(getSetupStatus.mock.calls.length).toBeGreaterThan(1);
      wizard.controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts the saved AI as ready when its first read fails during a cold start", async () => {
    vi.useFakeTimers();
    try {
      const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
      bridge.llmConfiguration.mockRejectedValueOnce(new TypeError());
      const wizard = mountWizard({ bridge, placement: "coach" });

      await act(async () => {
        const opening = wizard.controller.open();
        await vi.advanceTimersByTimeAsync(COLD_START_WINDOW_MS);
        await opening;
      });

      expect(bridge.llmConfiguration).toHaveBeenCalledTimes(2);
      expect(setupStatus(useEnduragentStore.getState())).toBe("loaded");
      expect(useEnduragentStore.getState().onboarding.readiness.provider).toBe(true);
      expect(coachSetupCard()).toBeNull();
      wizard.controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains unsaved provider drafts across an unavailable refresh and retry", async () => {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const wizard = mountWizard({ bridge });
    await wizard.open();
    wizard.controller.selectProvider("openrouter");
    wizard.controller.selectModel("__custom__");
    wizard.controller.setCustomModel("vendor/unsaved-model");
    const draftBeforeFailure = useEnduragentStore.getState().onboarding.draft;
    bridge.llmConfiguration.mockRejectedValueOnce(new TypeError("synthetic catalogue failure"));

    await act(async () => wizard.controller.refresh());

    expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(true);
    expect(useEnduragentStore.getState().onboarding.draft).toEqual(draftBeforeFailure);

    await act(async () => wizard.controller.refresh());

    expect(useEnduragentStore.getState().onboarding.loadUnavailable).toBe(false);
    expect(useEnduragentStore.getState().onboarding.draft).toEqual(draftBeforeFailure);
    wizard.controller.dispose();
  });

  it("blocks every credential mutation while repair is required without changing readiness", async () => {
    let repairRequired = false;
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const wizard = mountWizard({
      bridge,
      credentialMutationsBlocked: () => repairRequired,
    });
    await wizard.open();
    expect(setupReady(useEnduragentStore.getState())).toBe(true);

    repairRequired = true;
    wizard.controller.saveModelKey();
    wizard.controller.connectTrainingData();
    wizard.controller.retrySavedKeys();
    wizard.controller.startChatGptLogin();
    wizard.controller.retryChatGptActivation();
    wizard.controller.chooseImportFiles();
    wizard.controller.importDroppedFiles(["/tmp/synthetic.fit"]);

    await act(async () => Promise.resolve());
    expect(bridge.writeCredential).not.toHaveBeenCalled();
    expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
    expect(bridge.retryFailedCredentials).not.toHaveBeenCalled();
    expect(bridge.chatGptLogin).not.toHaveBeenCalled();
    expect(bridge.applyLlmSelection).not.toHaveBeenCalled();
    expect(bridge.chooseImportFiles).not.toHaveBeenCalled();
    expect(bridge.importFiles).not.toHaveBeenCalled();
    expect(wizard.controller.ownsDroppedImportFiles()).toBe(false);
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    wizard.controller.dispose();
  });

  it("keeps Chat locked with the Coach Setup card while no AI is ready", async () => {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();

    expect(useEnduragentStore.getState().onboarding.readiness.provider).toBe(false);
    expect(setupReady(useEnduragentStore.getState())).toBe(false);
    expect(coachSetup(useEnduragentStore.getState()).setupCard).toEqual({
      status: "loaded",
      trainingRow: false,
      usageLine: false,
    });
    expect(rowState("ai")).toBe("pending");
    expect(screen.getByRole("button", { name: "Choose AI" })).toBeEnabled();
    expect(document.querySelector('[data-setup-row="training"]')).toBeNull();
    wizard.controller.dispose();
  });

  it("unlocks Chat without training data once an AI is ready", async () => {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: false,
    }));
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();

    expect(useEnduragentStore.getState().onboarding.readiness.trainingData).toBe(false);
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    expect(coachSetup(useEnduragentStore.getState())).toMatchObject({
      setupCard: null,
      ridesChip: true,
    });
    expect(coachSetupCard()).toBeNull();
    wizard.controller.dispose();
  });
});
