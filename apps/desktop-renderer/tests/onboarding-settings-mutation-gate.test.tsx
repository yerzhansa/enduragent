import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  onboardingCredentialMutationsBlocked,
  setupSignInBlocked,
} from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { SettingsSetupPanel } from "../src/ui/onboarding/SettingsSetupPanel";
import { mountWizard, resetOnboardingStore, testBridge } from "./onboarding-harness";

function readyBridge() {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.getSetupStatus = vi.fn(async () => ({
    schemaVersion: 1 as const,
    durableTrainingData: true,
  }));
  return bridge;
}

function noAiBridge() {
  const bridge = readyBridge();
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  bridge.getSetupStatus = vi.fn(async () => ({
    schemaVersion: 1 as const,
    durableTrainingData: false,
  }));
  return bridge;
}

function setSavingOwners(savingOwners: readonly string[]): void {
  useEnduragentStore.setState((state) => ({
    settings: { ...state.settings, savingOwners },
  }));
}

function setupTrigger(id: "ai" | "training"): HTMLButtonElement {
  const trigger = document.querySelector<HTMLButtonElement>(`[data-setup-trigger="${id}"]`);
  if (trigger === null) throw new Error(`Setup trigger not found: ${id}`);
  return trigger;
}

describe("onboarding settings mutation gate", () => {
  beforeEach(() => resetOnboardingStore());
  afterEach(() => {
    setSavingOwners([]);
    resetOnboardingStore();
  });

  it("lets setup sign in while Telegram saves", async () => {
    setSavingOwners(["telegram"]);
    const bridge = noAiBridge();
    const wizard = mountWizard({
      bridge,
      placement: "coach",
      credentialMutationsBlocked: () =>
        onboardingCredentialMutationsBlocked(useEnduragentStore.getState()),
    });
    await wizard.open();

    expect(onboardingCredentialMutationsBlocked(useEnduragentStore.getState())).toBe(false);
    expect(setupSignInBlocked(useEnduragentStore.getState())).toBe(false);
    await act(async () => {
      wizard.controller.connectTrainingData();
      await Promise.resolve();
    });
    await waitFor(() => expect(bridge.signInWithIntervals).toHaveBeenCalledOnce());

    act(() => setSavingOwners(["session"]));
    expect(onboardingCredentialMutationsBlocked(useEnduragentStore.getState())).toBe(true);
    expect(setupSignInBlocked(useEnduragentStore.getState())).toBe(true);
    wizard.controller.dispose();
  });

  it("keeps Coach setup controls available only for the exact Telegram owner", async () => {
    setSavingOwners(["telegram"]);
    const wizard = mountWizard({ bridge: noAiBridge(), placement: "coach" });
    await wizard.open();

    expect(setupTrigger("ai")).toBeEnabled();
    expect(setupTrigger("training")).toBeEnabled();

    act(() => setSavingOwners(["telegram-reconcile"]));
    expect(setupTrigger("ai")).toBeDisabled();
    expect(setupTrigger("training")).toBeDisabled();

    act(() => setSavingOwners(["telegram"]));
    wizard.rendered.rerender(<SettingsSetupPanel />);
    expect(setupTrigger("ai")).toBeDisabled();
    expect(setupTrigger("training")).toBeDisabled();
    wizard.controller.dispose();
  });

  it("blocks onboarding credential mutations while a global reset is uncertain", async () => {
    useEnduragentStore.setState((state) => ({
      settings: {
        ...state.settings,
        credentials: { status: "closed", resetUncertain: true },
      },
    }));

    expect(onboardingCredentialMutationsBlocked(useEnduragentStore.getState())).toBe(true);
    const wizard = mountWizard({ bridge: readyBridge() });
    await wizard.open();

    expect(setupTrigger("ai")).toBeDisabled();
    expect(setupTrigger("training")).toBeDisabled();
    wizard.controller.dispose();
    useEnduragentStore.setState((state) => ({
      settings: { ...state.settings, credentials: { status: "closed" } },
    }));
  });

  it("blocks Coach setup controls while another settings mutation is active", async () => {
    setSavingOwners(["session"]);
    const wizard = mountWizard({
      bridge: noAiBridge(),
      placement: "coach",
      credentialMutationsBlocked: () =>
        onboardingCredentialMutationsBlocked(useEnduragentStore.getState()),
    });
    await wizard.open();

    expect(setupTrigger("ai")).toBeDisabled();
    expect(setupTrigger("training")).toBeDisabled();
    wizard.controller.dispose();
  });
});
