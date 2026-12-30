import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { CredentialSlotStatus } from "../src/onboarding/machine";
import { useEnduragentStore } from "../src/state/store";
import {
  errorText,
  mountWizard,
  openTrainingPanel,
  panel,
  panelButton,
  resetOnboardingStore,
  retryButtons,
  rowState,
  rowSubtitle,
  testBridge,
  type MountedWizard,
  type TestBridge,
} from "./onboarding-harness";

const SIGN_IN = "Sign in with Intervals.icu";
const COMPLETING = "Completing sign-in…";
const NOT_WORKING = "Signed in, but not working yet";
const CONNECTED = "Connected · where your rides come from";

const intervals = (runtimeState: "active" | "waiting" | "failed") =>
  ({ slot: "intervals-icu", state: "configured", runtimeState }) as const;

function deferred<T>() {
  const settle: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((resolve) => {
    settle.resolve = resolve;
  });
  return { promise, resolve: (value: T) => settle.resolve?.(value) };
}

function disconnectedBridge(): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  return bridge;
}

async function openSettings(bridge: TestBridge): Promise<MountedWizard> {
  const wizard = mountWizard({ bridge, placement: "settings" });
  await wizard.open();
  return wizard;
}

async function signInDuringReply(bridge: TestBridge, wizard: MountedWizard): Promise<void> {
  const user = userEvent.setup();
  bridge.signInWithIntervals.mockResolvedValue({
    outcome: "saved-not-active",
    current: intervals("waiting"),
  });
  await openTrainingPanel(user);
  await user.click(panelButton("training", SIGN_IN));
  await waitFor(() => {
    expect(wizard.controller.state().busy).toBe(false);
  });
}

async function waitEnds(
  bridge: TestBridge,
  wizard: MountedWizard,
  status: CredentialSlotStatus,
): Promise<void> {
  bridge.credentialStatuses.mockResolvedValue([status]);
  await act(async () => wizard.controller.refreshSignInStatus());
}

describe("an intervals.icu sign-in that waits for a running reply", () => {
  afterEach(() => {
    useEnduragentStore.getState().setIntervalsSignInRejected(false, false);
    resetOnboardingStore();
  });

  it("completes in the row with only Disconnect, and connects when the reply ends", async () => {
    const bridge = disconnectedBridge();
    const wizard = await openSettings(bridge);
    await signInDuringReply(bridge, wizard);

    expect(rowSubtitle("training")).toBe(COMPLETING);
    expect(rowState("training")).toBe("none");
    expect(errorText()).toBe("");
    expect(retryButtons()).toHaveLength(0);
    expect(panel("training")).toBeNull();
    expect(panel("training-recovery")).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeInTheDocument();

    await waitEnds(bridge, wizard, intervals("active"));

    expect(rowSubtitle("training")).toBe(CONNECTED);
    expect(rowState("training")).toBe("ready");
    wizard.controller.dispose();
  });

  it("offers Retry when the reply has ended and the sign-in still does not work", async () => {
    const bridge = disconnectedBridge();
    const wizard = await openSettings(bridge);
    await signInDuringReply(bridge, wizard);

    await waitEnds(bridge, wizard, intervals("failed"));

    expect(rowSubtitle("training")).toBe(NOT_WORKING);
    expect(rowState("training")).toBe("attention");
    expect(retryButtons()).toHaveLength(1);
    wizard.controller.dispose();
  });

  it("does not ask to sign in again while the new sign-in waits", async () => {
    const bridge = disconnectedBridge();
    bridge.credentialStatuses.mockResolvedValue([intervals("waiting")]);
    const wizard = await openSettings(bridge);

    act(() => useEnduragentStore.getState().setIntervalsSignInRejected(true, true));

    expect(rowSubtitle("training")).toBe(COMPLETING);
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
    wizard.controller.dispose();
  });

  it.each(["active", "waiting"] as const)(
    "takes the failure message away once the sign-in is %s",
    async (runtimeState) => {
      const user = userEvent.setup();
      const bridge = disconnectedBridge();
      bridge.signInWithIntervals.mockResolvedValue({
        outcome: "saved-not-active",
        current: intervals("failed"),
      });
      const wizard = await openSettings(bridge);
      await openTrainingPanel(user);
      await user.click(panelButton("training", SIGN_IN));
      await waitFor(() => {
        expect(errorText()).toContain("couldn’t start using it");
      });

      await waitEnds(bridge, wizard, intervals(runtimeState));

      expect(errorText()).toBe("");
      expect(panel("training-recovery")).toBeNull();
      wizard.controller.dispose();
    },
  );

  it("keeps a message about another key when the sign-in connects", async () => {
    const bridge = disconnectedBridge();
    bridge.credentialStatuses.mockResolvedValue([intervals("waiting")]);
    bridge.retryFailedCredentials.mockRejectedValue(new Error("synthetic failure"));
    const wizard = await openSettings(bridge);
    await act(async () => wizard.controller.retrySavedKeys());
    expect(wizard.controller.state().fixedError).toBe("runtime-unavailable");

    await waitEnds(bridge, wizard, intervals("active"));

    expect(wizard.controller.state().fixedError).toBe("runtime-unavailable");
    wizard.controller.dispose();
  });

  it("catches up when the wait ends while Settings is busy", async () => {
    const bridge = disconnectedBridge();
    bridge.credentialStatuses.mockResolvedValue([intervals("waiting")]);
    const retried = deferred<readonly CredentialSlotStatus[]>();
    bridge.retryFailedCredentials.mockImplementation(() => retried.promise);
    const wizard = await openSettings(bridge);
    await act(async () => wizard.controller.retrySavedKeys());
    expect(wizard.controller.state().busy).toBe(true);

    await waitEnds(bridge, wizard, intervals("active"));
    expect(rowSubtitle("training")).toBe(COMPLETING);
    await act(async () => retried.resolve([intervals("waiting")]));

    await waitFor(() => {
      expect(rowSubtitle("training")).toBe(CONNECTED);
    });
    wizard.controller.dispose();
  });

  it("catches up when the wait ends while Settings is loading", async () => {
    const bridge = disconnectedBridge();
    const firstRead = deferred<readonly CredentialSlotStatus[]>();
    bridge.credentialStatuses.mockImplementationOnce(() => firstRead.promise);
    const wizard = mountWizard({ bridge, placement: "settings" });
    const opened = wizard.open();

    await waitEnds(bridge, wizard, intervals("active"));
    await act(async () => firstRead.resolve([intervals("waiting")]));
    await opened;

    await waitFor(() => {
      expect(rowSubtitle("training")).toBe(CONNECTED);
    });
    wizard.controller.dispose();
  });
});
