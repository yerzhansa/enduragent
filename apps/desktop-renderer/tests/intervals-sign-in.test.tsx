import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { IntervalsCredentialMutationResult } from "../src/onboarding/bridge";
import { useEnduragentStore } from "../src/state/store";
import {
  errorText,
  mountWizard,
  openTrainingPanel,
  panel,
  panelButton,
  resetOnboardingStore,
  rowState,
  rowSubtitle,
  setupRow,
  testBridge,
  type MountedWizard,
  type TestBridge,
  type UserEvent,
} from "./onboarding-harness";

const SIGN_IN = "Sign in with Intervals.icu";
const WAITING = "Waiting for browser…";
const COMPLETING = "Completing sign-in…";
const CANCEL_SIGN_IN = "Cancel sign-in";
const REOPEN = "Open the sign-in page again";
const IDLE_HINT =
  "Opens Intervals.icu in your browser. You approve access there, and Enduragent never sees your password.";
const WAITING_HINT = "Finish in your browser. Enduragent carries on by itself once you approve.";
const COMPLETING_HINT = "Approved. Saving the connection on this Mac…";

const MISSING = { slot: "intervals-icu", state: "missing", runtimeState: null } as const;
const ACTIVE = { slot: "intervals-icu", state: "configured", runtimeState: "active" } as const;
const FAILED = { slot: "intervals-icu", state: "configured", runtimeState: "failed" } as const;

interface PendingSignIn {
  readonly promise: Promise<IntervalsCredentialMutationResult>;
  resolve(result: IntervalsCredentialMutationResult): void;
}

function pendingSignIn(): PendingSignIn {
  const settle: { resolve?: (result: IntervalsCredentialMutationResult) => void } = {};
  const promise = new Promise<IntervalsCredentialMutationResult>((resolve) => {
    settle.resolve = resolve;
  });
  return {
    promise,
    resolve(result) {
      settle.resolve?.(result);
    },
  };
}

function signInBridge(): { readonly bridge: TestBridge; readonly signIn: PendingSignIn } {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  const signIn = pendingSignIn();
  bridge.signInWithIntervals.mockImplementation(() => signIn.promise);
  return { bridge, signIn };
}

function trainingPanel(): HTMLElement {
  const host = panel("training");
  if (host === null) throw new Error("Training panel is not open");
  return host;
}

function buttonNames(): readonly string[] {
  return Array.from(trainingPanel().querySelectorAll("button"), (entry) => entry.textContent ?? "");
}

function signInPhase(): string {
  return useEnduragentStore.getState().onboarding.intervalsSignIn.phase;
}

async function startSignIn(user: UserEvent, bridge: TestBridge): Promise<void> {
  await openTrainingPanel(user);
  await user.click(panelButton("training", SIGN_IN));
  await waitFor(() => {
    expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
  });
  expect(signInPhase()).toBe("waiting-for-browser");
}

async function settle(
  wizard: MountedWizard,
  signIn: PendingSignIn,
  result: IntervalsCredentialMutationResult,
): Promise<void> {
  signIn.resolve(result);
  await waitFor(() => {
    expect(wizard.controller.state().busy).toBe(false);
  });
}

describe("Intervals.icu sign-in panel", () => {
  afterEach(() => {
    resetOnboardingStore();
  });

  it.each(["coach", "settings"] as const)(
    "offers sign-in, Cancel and ride import while idle (%s)",
    async (placement) => {
      const user = userEvent.setup();
      const { bridge } = signInBridge();
      const wizard = mountWizard({ bridge, placement });
      await wizard.open();

      await openTrainingPanel(user);

      expect(signInPhase()).toBe("idle");
      expect(panelButton("training", "Cancel Intervals.icu setup")).toBeEnabled();
      expect(panelButton("training", SIGN_IN)).toBeEnabled();
      if (placement === "coach") {
        expect(buttonNames()).toEqual(["Cancel", SIGN_IN]);
        expect(
          within(setupRow("training")).getByRole("button", { name: "Import ride files" }),
        ).toBeEnabled();
      } else {
        expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
        expect(panelButton("training", "Import ride files instead")).toBeEnabled();
      }
      expect(trainingPanel()).toHaveTextContent(IDLE_HINT);
      expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
      wizard.controller.dispose();
    },
  );

  it.each(["coach", "settings"] as const)(
    "waits for the browser with Cancel sign-in and reopen controls (%s)",
    async (placement) => {
      const user = userEvent.setup();
      const { bridge, signIn } = signInBridge();
      const wizard = mountWizard({ bridge, placement });
      await wizard.open();

      await startSignIn(user, bridge);

      expect(buttonNames()).toEqual([CANCEL_SIGN_IN, WAITING, REOPEN]);
      expect(panelButton("training", CANCEL_SIGN_IN)).toBeEnabled();
      expect(panelButton("training", WAITING)).toBeDisabled();
      expect(panelButton("training", REOPEN)).toBeEnabled();
      expect(trainingPanel()).toHaveTextContent(WAITING_HINT);
      expect(bridge.signInWithIntervals.mock.calls[0]).toEqual([]);
      expect(bridge.writeCredential).not.toHaveBeenCalled();

      await settle(wizard, signIn, {
        outcome: "refused",
        reason: "sign-in-cancelled",
        current: MISSING,
      });
      wizard.controller.dispose();
    },
  );

  it("moves to completing when the browser approval arrives", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    act(() => {
      bridge.emitIntervalsSignInProgress("completing-sign-in");
    });

    expect(signInPhase()).toBe("completing-sign-in");
    expect(buttonNames()).toEqual([COMPLETING]);
    expect(panelButton("training", COMPLETING)).toBeDisabled();
    expect(trainingPanel()).toHaveTextContent(COMPLETING_HINT);

    await settle(wizard, signIn, { outcome: "applied", current: ACTIVE });
    expect(rowState("training")).toBe("ready");
    expect(signInPhase()).toBe("idle");
    wizard.controller.dispose();
  });

  it("ignores sign-in progress when no sign-in is running", async () => {
    const user = userEvent.setup();
    const { bridge } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await openTrainingPanel(user);

    act(() => {
      bridge.emitIntervalsSignInProgress("completing-sign-in");
    });

    expect(signInPhase()).toBe("idle");
    expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
    wizard.controller.dispose();
  });

  it("cancels a waiting sign-in and returns to idle without an error", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    bridge.cancelIntervalsSignIn.mockImplementation(async () => {
      signIn.resolve({ outcome: "refused", reason: "sign-in-cancelled", current: MISSING });
      return true;
    });
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    await user.click(panelButton("training", CANCEL_SIGN_IN));

    expect(bridge.cancelIntervalsSignIn).toHaveBeenCalledOnce();
    expect(bridge.cancelIntervalsSignIn.mock.calls[0]).toEqual([]);
    await waitFor(() => {
      expect(signInPhase()).toBe("idle");
    });
    expect(wizard.controller.state().busy).toBe(false);
    expect(wizard.controller.state().fixedError).toBeNull();
    expect(errorText()).toBe("");
    expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
    expect(panelButton("training", SIGN_IN)).toBeEnabled();
    expect(rowState("training")).toBe("pending");
    expect(bridge.reopenIntervalsSignIn).not.toHaveBeenCalled();
    wizard.controller.dispose();
  });

  it("clears an earlier sign-in error when the next sign-in is cancelled", async () => {
    const user = userEvent.setup();
    const { bridge } = signInBridge();
    bridge.signInWithIntervals
      .mockResolvedValueOnce({ outcome: "refused", reason: "sign-in-timed-out", current: MISSING })
      .mockResolvedValueOnce({ outcome: "refused", reason: "sign-in-cancelled", current: MISSING });
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await openTrainingPanel(user);

    await user.click(panelButton("training", SIGN_IN));
    await waitFor(() => {
      expect(errorText()).toBe(
        "Sign-in timed out after 5 minutes. Sign in again when you’re ready.",
      );
    });

    await user.click(panelButton("training", SIGN_IN));
    await waitFor(() => {
      expect(bridge.signInWithIntervals).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(wizard.controller.state().busy).toBe(false);
    });
    expect(wizard.controller.state().fixedError).toBeNull();
    expect(errorText()).toBe("");
    expect(signInPhase()).toBe("idle");
    wizard.controller.dispose();
  });

  it("reopens the sign-in page while waiting for the browser", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    await user.click(panelButton("training", REOPEN));

    expect(bridge.reopenIntervalsSignIn).toHaveBeenCalledOnce();
    expect(bridge.reopenIntervalsSignIn.mock.calls[0]).toEqual([]);
    expect(bridge.cancelIntervalsSignIn).not.toHaveBeenCalled();
    expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
    expect(signInPhase()).toBe("waiting-for-browser");
    expect(buttonNames()).toEqual([CANCEL_SIGN_IN, WAITING, REOPEN]);

    await settle(wizard, signIn, {
      outcome: "refused",
      reason: "sign-in-cancelled",
      current: MISSING,
    });
    wizard.controller.dispose();
  });

  it("ignores cancel and reopen unless a sign-in waits for the browser", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();

    wizard.controller.cancelIntervalsSignIn();
    wizard.controller.reopenIntervalsSignIn();
    expect(bridge.cancelIntervalsSignIn).not.toHaveBeenCalled();
    expect(bridge.reopenIntervalsSignIn).not.toHaveBeenCalled();

    await startSignIn(user, bridge);
    act(() => {
      bridge.emitIntervalsSignInProgress("completing-sign-in");
    });
    wizard.controller.cancelIntervalsSignIn();
    wizard.controller.reopenIntervalsSignIn();
    expect(bridge.cancelIntervalsSignIn).not.toHaveBeenCalled();
    expect(bridge.reopenIntervalsSignIn).not.toHaveBeenCalled();

    await settle(wizard, signIn, { outcome: "applied", current: ACTIVE });
    wizard.controller.dispose();
  });

  it("explains denied access under the Intervals.icu row and offers sign-in again", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    await settle(wizard, signIn, {
      outcome: "refused",
      reason: "sign-in-denied",
      current: MISSING,
    });

    expect(wizard.controller.state().fixedError).toBe("intervals-sign-in-denied");
    expect(errorText()).toBe(
      "Access wasn’t allowed on Intervals.icu. Sign in again when you’re ready.",
    );
    expect(trainingPanel().contains(document.querySelector("#onboarding-error-settings"))).toBe(
      true,
    );
    expect(signInPhase()).toBe("idle");
    expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
    expect(panelButton("training", SIGN_IN)).toBeEnabled();
    expect(rowState("training")).toBe("pending");
    wizard.controller.dispose();
  });

  it("names the connected athlete after sign-in in Settings", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge, placement: "settings" });
    await wizard.open();
    await startSignIn(user, bridge);

    await settle(wizard, signIn, {
      outcome: "applied",
      current: ACTIVE,
      athleteName: "Test Athlete",
    });

    await waitFor(() => {
      expect(rowState("training")).toBe("ready");
    });
    expect(rowSubtitle("training")).toBe("Connected as Test Athlete · where your rides come from");
    expect(panel("training")).toBeNull();
    expect(useEnduragentStore.getState().onboarding.intervalsSignIn).toEqual({
      phase: "idle",
      athleteName: "Test Athlete",
    });
    wizard.controller.dispose();
  });

  it("drops the training row from the Coach Setup card once sign-in connects", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge, placement: "coach" });
    await wizard.open();
    await startSignIn(user, bridge);

    await settle(wizard, signIn, {
      outcome: "applied",
      current: ACTIVE,
      athleteName: "Test Athlete",
    });

    await waitFor(() => {
      expect(document.querySelector('[data-setup-row="training"]')).toBeNull();
    });
    expect(rowState("ai")).toBe("pending");
    expect(panel("training")).toBeNull();
    expect(useEnduragentStore.getState().onboarding.intervalsSignIn).toEqual({
      phase: "idle",
      athleteName: "Test Athlete",
    });
    wizard.controller.dispose();
  });

  it("keeps the plain connected subtitle when the athlete name is unknown", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    await settle(wizard, signIn, { outcome: "applied", current: ACTIVE });

    await waitFor(() => {
      expect(rowState("training")).toBe("ready");
    });
    expect(rowSubtitle("training")).toBe("Connected · where your rides come from");
    wizard.controller.dispose();
  });

  it("cancels a waiting sign-in when the setup surface closes", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    act(() => {
      wizard.controller.close();
    });

    expect(bridge.cancelIntervalsSignIn).toHaveBeenCalledOnce();
    expect(bridge.cancelIntervalsSignIn.mock.calls[0]).toEqual([]);
    signIn.resolve({ outcome: "refused", reason: "sign-in-cancelled", current: MISSING });
    await act(async () => {
      await signIn.promise;
    });
    wizard.controller.dispose();
    expect(bridge.cancelIntervalsSignIn).toHaveBeenCalledOnce();
  });

  it("stays busy after reopening until the cancelled sign-in settles", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    act(() => {
      wizard.controller.close();
    });
    await wizard.open();

    expect(signInPhase()).toBe("waiting-for-browser");
    expect(wizard.controller.state().busy).toBe(true);
    signIn.resolve({ outcome: "refused", reason: "sign-in-cancelled", current: MISSING });
    await waitFor(() => {
      expect(signInPhase()).toBe("idle");
    });
    expect(wizard.controller.state().busy).toBe(false);
    expect(wizard.controller.state().fixedError).toBeNull();
    expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
    wizard.controller.dispose();
  });

  it("shows the validation error and frees the row when the sign-in bridge rejects", async () => {
    const user = userEvent.setup();
    const { bridge } = signInBridge();
    bridge.signInWithIntervals.mockRejectedValue(new TypeError());
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await openTrainingPanel(user);

    await user.click(panelButton("training", SIGN_IN));

    await waitFor(() => {
      expect(wizard.controller.state().busy).toBe(false);
    });
    expect(signInPhase()).toBe("idle");
    expect(wizard.controller.state().fixedError).toBe("intervals-validation-unavailable");
    expect(buttonNames()).toContain(SIGN_IN);
    wizard.controller.dispose();
  });

  it("applies a sign-in that finishes after setup was closed and reopened", async () => {
    const user = userEvent.setup();
    const { bridge, signIn } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);
    act(() => {
      bridge.emitIntervalsSignInProgress("completing-sign-in");
    });

    act(() => {
      wizard.controller.close();
    });
    await wizard.open();
    expect(buttonNames()).toEqual([COMPLETING]);

    signIn.resolve({ outcome: "applied", current: ACTIVE, athleteName: "Test Athlete" });

    await waitFor(() => {
      expect(rowState("training")).toBe("ready");
    });
    expect(signInPhase()).toBe("idle");
    expect(wizard.controller.state().busy).toBe(false);
    expect(wizard.controller.state().fixedError).toBeNull();
    expect(rowSubtitle("training")).toBe("Connected as Test Athlete · where your rides come from");
    wizard.controller.dispose();
  });

  it("cancels a waiting sign-in when the setup surface is disposed", async () => {
    const user = userEvent.setup();
    const { bridge } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await startSignIn(user, bridge);

    act(() => {
      wizard.controller.dispose();
    });

    expect(bridge.cancelIntervalsSignIn).toHaveBeenCalledOnce();
  });

  it("does not cancel anything when setup closes without a waiting sign-in", async () => {
    const { bridge } = signInBridge();
    const wizard = mountWizard({ bridge });
    await wizard.open();

    act(() => {
      wizard.controller.close();
    });

    expect(bridge.cancelIntervalsSignIn).not.toHaveBeenCalled();
    wizard.controller.dispose();
  });

  describe("when intervals.icu stops accepting the sign-in", () => {
    const REJECTED_SUBTITLE =
      "Intervals.icu stopped accepting the sign-in. Sign in again to keep syncing.";
    const SIGN_IN_AGAIN = "Sign in again";

    afterEach(() => {
      useEnduragentStore.getState().setIntervalsSignInRejected(false, false);
    });

    function rejectedBridge() {
      const value = signInBridge();
      value.bridge.credentialStatuses.mockResolvedValue([ACTIVE]);
      return value;
    }

    async function signInAgain(user: UserEvent): Promise<void> {
      await user.click(screen.getByRole("button", { name: SIGN_IN_AGAIN }));
      expect(trainingPanel()).toHaveTextContent("Sign in to Intervals.icu again");
      expect(trainingPanel().querySelector("[data-intervals-disclosure]")).not.toBeNull();
      await user.click(panelButton("training", SIGN_IN));
    }

    function trainingRowActions(): readonly string[] {
      return Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-setup-row="training"] button'),
        (entry) => entry,
      )
        .filter((entry) => entry.closest("[data-setup-row-title]") === null)
        .map((entry) => entry.getAttribute("aria-label") ?? entry.textContent ?? "");
    }

    it("shows the warning with Disconnect beside Sign in again in Settings", async () => {
      const { bridge } = rejectedBridge();
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();
      expect(rowState("training")).toBe("ready");
      expect(trainingRowActions()).toEqual(["Disconnect Intervals.icu"]);

      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
      });

      expect(rowState("training")).toBe("attention");
      expect(
        document.querySelector('[data-setup-row="training"] [data-setup-disc="attention"]'),
      ).toHaveTextContent("!");
      expect(rowSubtitle("training")).toBe(REJECTED_SUBTITLE);
      expect(trainingRowActions()).toEqual(["Disconnect Intervals.icu", SIGN_IN_AGAIN]);
      expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
      wizard.controller.dispose();
    });

    it.each([
      ["was already rejected", true],
      ["is rejected again on the next coach refresh", false],
    ] as const)(
      "never names a hidden Retry saved keys when the sign-in %s",
      async (_case, rejectedBeforeSignIn) => {
        const user = userEvent.setup();
        const { bridge, signIn } = rejectedBridge();
        const wizard = mountWizard({ bridge, placement: "settings" });
        await wizard.open();
        if (rejectedBeforeSignIn) {
          act(() => {
            useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
          });
          await signInAgain(user);
        } else {
          act(() => {
            useEnduragentStore.getState().onboardingActions?.connectTrainingData();
          });
        }
        signIn.resolve({ outcome: "saved-not-active", current: FAILED });
        await waitFor(() => {
          expect(useEnduragentStore.getState().onboarding.wizard.busy).toBe(false);
        });
        if (!rejectedBeforeSignIn) {
          expect(errorText()).toContain("Choose Retry saved keys to try again.");
          act(() => {
            useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
          });
        }

        expect(rowSubtitle("training")).toBe(REJECTED_SUBTITLE);
        expect(screen.queryByRole("button", { name: "Retry saved keys" })).toBeNull();
        expect(screen.getByRole("button", { name: SIGN_IN_AGAIN })).toBeEnabled();
        expect(
          errorText(),
          "with Retry saved keys hidden, the message should point at Sign in again",
        ).toBe("The Intervals.icu sign-in couldn’t be activated. Sign in again.");
        expect(document.querySelector(".onboarding-error-announcer")).toHaveTextContent(
          "The Intervals.icu sign-in couldn’t be activated. Sign in again.",
        );
        wizard.controller.dispose();
      },
    );

    it("opens the sign-in panel with the disclosure before signing in again", async () => {
      const user = userEvent.setup();
      const { bridge, signIn } = rejectedBridge();
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();
      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
      });

      await user.click(screen.getByRole("button", { name: SIGN_IN_AGAIN }));

      expect(screen.getByRole("button", { name: SIGN_IN_AGAIN })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(trainingPanel()).toHaveTextContent("Sign in to Intervals.icu again");
      expect(trainingPanel()).toHaveTextContent("What Enduragent does with Intervals.icu");
      expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
      expect(bridge.signInWithIntervals).not.toHaveBeenCalled();

      await user.click(panelButton("training", SIGN_IN));

      await waitFor(() => {
        expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
      });
      expect(signInPhase()).toBe("waiting-for-browser");
      expect(buttonNames()).toEqual([CANCEL_SIGN_IN, WAITING, REOPEN]);
      expect(screen.getByRole("button", { name: SIGN_IN_AGAIN })).toBeDisabled();

      signIn.resolve({ outcome: "applied", current: ACTIVE, athleteName: "Test Athlete" });
      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(false, true);
      });
      await waitFor(() => {
        expect(rowState("training")).toBe("ready");
      });
      expect(rowSubtitle("training")).toBe(
        "Connected as Test Athlete · where your rides come from",
      );
      expect(panel("training")).toBeNull();
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toHaveFocus();
      });
      wizard.controller.dispose();
    });

    it("keeps the warning and shows the reason when signing in again fails", async () => {
      const user = userEvent.setup();
      const { bridge, signIn } = rejectedBridge();
      const wizard = mountWizard({ bridge });
      await wizard.open();
      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
      });
      await signInAgain(user);
      await waitFor(() => {
        expect(signInPhase()).toBe("waiting-for-browser");
      });

      await settle(wizard, signIn, {
        outcome: "refused",
        reason: "training-account-mismatch",
        current: ACTIVE,
      });

      expect(rowState("training")).toBe("attention");
      expect(rowSubtitle("training")).toBe(REJECTED_SUBTITLE);
      expect(errorText()).not.toBe("");
      expect(screen.getByRole("button", { name: SIGN_IN_AGAIN })).toBeEnabled();
      expect(document.querySelectorAll('[id^="onboarding-error-"]')).toHaveLength(1);
      wizard.controller.dispose();
    });

    it("shows the amber row instead of Retry when the saved sign-in failed to apply in Settings", async () => {
      const user = userEvent.setup();
      const { bridge, signIn } = signInBridge();
      const FAILED = { ...ACTIVE, runtimeState: "failed" } as const;
      bridge.credentialStatuses.mockResolvedValue([FAILED]);
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();
      expect(screen.getByRole("button", { name: "Retry saved keys" })).toBeInTheDocument();

      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
      });

      expect(rowState("training")).toBe("attention");
      expect(rowSubtitle("training")).toBe(REJECTED_SUBTITLE);
      expect(screen.queryByRole("button", { name: "Retry saved keys" })).toBeNull();
      expect(panel("training-recovery")).toBeNull();

      await signInAgain(user);
      await waitFor(() => {
        expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
      });
      expect(signInPhase()).toBe("waiting-for-browser");
      expect(bridge.retryFailedCredentials).not.toHaveBeenCalled();

      signIn.resolve({ outcome: "applied", current: ACTIVE });
      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(false, true);
      });
      await waitFor(() => {
        expect(rowState("training")).toBe("ready");
      });
      expect(screen.queryByRole("button", { name: "Retry saved keys" })).toBeNull();
      wizard.controller.dispose();
    });

    it("ignores a rejected flag when nothing is connected", async () => {
      const { bridge } = signInBridge();
      const wizard = mountWizard({ bridge });
      await wizard.open();
      act(() => {
        useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
      });

      expect(rowState("training")).toBe("pending");
      expect(screen.queryByRole("button", { name: SIGN_IN_AGAIN })).toBeNull();
      wizard.controller.dispose();
    });
  });

  describe("before the athlete agrees to sign in", () => {
    it.each(["coach", "settings"] as const)(
      "says what Enduragent reads, writes and shares above Sign in (%s)",
      async (placement) => {
        const user = userEvent.setup();
        const { bridge } = signInBridge();
        const wizard = mountWizard({ bridge, placement });
        await wizard.open();

        await openTrainingPanel(user);

        const disclosure = trainingPanel().querySelector<HTMLElement>(
          "[data-intervals-disclosure]",
        );
        expect(disclosure).not.toBeNull();
        expect(
          Array.from(disclosure?.querySelectorAll("li") ?? [], (item) => item.textContent),
        ).toEqual([
          "Reads your rides, wellness, calendar and sport settings, such as FTP and zones.",
          "Writes only workouts you approve and an FTP you confirm.",
          "Sends the training numbers a reply needs to the AI that powers your coach, under that service’s terms. Enduragent never uses your data to train AI.",
          "Keeps your rides on this Mac. Disconnect here anytime, or remove Enduragent’s access in your Intervals.icu settings.",
        ]);
        const privacy = within(trainingPanel()).getByRole("link", { name: "Privacy policy" });
        expect(privacy).toHaveAttribute("href", "https://enduragent.icu/privacy.html");
        expect(privacy).toHaveAttribute("target", "_blank");
        expect(privacy).toHaveAttribute("rel", "noopener noreferrer");
        const signIn = panelButton("training", SIGN_IN);
        expect(
          disclosure?.compareDocumentPosition(signIn) ?? 0,
          "the disclosure must come before the Sign in button",
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
        wizard.controller.dispose();
      },
    );

    it("opens the panel at its heading when another page asks for sign-in", async () => {
      const { bridge } = signInBridge();
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();
      expect(panel("training")).toBeNull();

      act(() => {
        useEnduragentStore.getState().requestIntervalsSignIn();
      });

      await waitFor(() => {
        expect(screen.getByRole("heading", { name: "Connect Intervals.icu" })).toHaveFocus();
      });
      expect(trainingPanel().querySelector("[data-intervals-disclosure]")).not.toBeNull();
      expect(useEnduragentStore.getState().intervalsSignInRequested).toBe(false);
      expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
      wizard.controller.dispose();
    });

    it("moves focus back to the heading when sign-in is asked for again while the panel is open", async () => {
      const user = userEvent.setup();
      const { bridge } = signInBridge();
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();
      await openTrainingPanel(user);
      panelButton("training", SIGN_IN).focus();

      act(() => {
        useEnduragentStore.getState().requestIntervalsSignIn();
      });

      await waitFor(() => {
        expect(screen.getByRole("heading", { name: "Connect Intervals.icu" })).toHaveFocus();
      });
      wizard.controller.dispose();
    });

    describe("when a working sign-in may not change what a page needs", () => {
      it("opens the sign-in again panel, and signing in there asks for access again", async () => {
        const user = userEvent.setup();
        const { bridge, signIn } = signInBridge();
        bridge.credentialStatuses.mockResolvedValue([ACTIVE]);
        const wizard = mountWizard({ bridge, placement: "settings" });
        await wizard.open();
        expect(rowState("training")).toBe("ready");
        expect(panel("training")).toBeNull();

        act(() => {
          useEnduragentStore.getState().requestIntervalsSignIn();
        });

        await waitFor(() => {
          expect(
            screen.getByRole("heading", { name: "Sign in to Intervals.icu again" }),
          ).toHaveFocus();
        });
        expect(trainingPanel().querySelector("[data-intervals-disclosure]")).not.toBeNull();
        expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
        expect(bridge.signInWithIntervals).not.toHaveBeenCalled();

        await user.click(panelButton("training", SIGN_IN));
        await waitFor(() => {
          expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
        });
        signIn.resolve({ outcome: "applied", current: ACTIVE, athleteName: "Test Athlete" });

        await waitFor(() => {
          expect(panel("training")).toBeNull();
        });
        expect(rowState("training")).toBe("ready");
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toHaveFocus();
        });
        wizard.controller.dispose();
      });

      it("closes on Cancel, returns focus to the row and stays closed", async () => {
        const user = userEvent.setup();
        const { bridge } = signInBridge();
        bridge.credentialStatuses.mockResolvedValue([ACTIVE]);
        const wizard = mountWizard({ bridge, placement: "settings" });
        await wizard.open();
        act(() => {
          useEnduragentStore.getState().requestIntervalsSignIn();
        });
        await waitFor(() => {
          expect(panel("training")).not.toBeNull();
        });

        await user.click(panelButton("training", "Cancel Intervals.icu setup"));

        expect(panel("training")).toBeNull();
        expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toHaveFocus();
        act(() => {
          useEnduragentStore.getState().setIntervalsSignInRejected(true, true);
        });
        expect(rowState("training")).toBe("attention");
        expect(panel("training"), "an old request must not reopen the panel").toBeNull();
        act(() => {
          useEnduragentStore.getState().setIntervalsSignInRejected(false, true);
        });
        expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
        wizard.controller.dispose();
      });
    });
  });

  describe("with a pasted API key from before sign-in", () => {
    const RETIRED = {
      slot: "intervals-icu",
      state: "configured",
      runtimeState: "retired",
    } as const;
    const PASTED_SUBTITLE =
      "Sign in with Intervals.icu to keep syncing. Your rides stay on this Mac.";

    it("asks for sign-in calmly and offers Disconnect beside Sign in in Settings", async () => {
      const user = userEvent.setup();
      const { bridge } = signInBridge();
      bridge.credentialStatuses.mockResolvedValue([RETIRED]);
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();

      expect(rowState("training")).toBe("attention");
      expect(rowSubtitle("training")).toBe(PASTED_SUBTITLE);
      expect(screen.queryByRole("button", { name: "Retry saved keys" })).toBeNull();
      const trigger = screen.getByRole("button", { name: "Sign in" });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeInTheDocument();

      await user.click(trigger);

      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("heading", { name: "Sign in to keep syncing" })).toHaveFocus();
      expect(trainingPanel()).toHaveTextContent(
        "Enduragent no longer syncs with a pasted API key. Sign in with Intervals.icu; your rides, Plans, reviews and notes stay.",
      );
      expect(trainingPanel().querySelector("[data-intervals-disclosure]")).not.toBeNull();
      expect(buttonNames()).toEqual(["Cancel", SIGN_IN, "Import ride files instead"]);
      expect(bridge.signInWithIntervals).not.toHaveBeenCalled();
      wizard.controller.dispose();
    });

    it("returns to a connected row once sign-in replaces the pasted key", async () => {
      const user = userEvent.setup();
      const { bridge, signIn } = signInBridge();
      bridge.credentialStatuses.mockResolvedValue([RETIRED]);
      const wizard = mountWizard({ bridge, placement: "settings" });
      await wizard.open();

      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await user.click(panelButton("training", SIGN_IN));
      await waitFor(() => {
        expect(bridge.signInWithIntervals).toHaveBeenCalledOnce();
      });
      bridge.credentialStatuses.mockResolvedValue([ACTIVE]);
      signIn.resolve({ outcome: "applied", current: ACTIVE, athleteName: "Test Athlete" });

      await waitFor(() => {
        expect(rowState("training")).toBe("ready");
      });
      expect(rowSubtitle("training")).toBe(
        "Connected as Test Athlete · where your rides come from",
      );
      expect(panel("training")).toBeNull();
      wizard.controller.dispose();
    });
  });
});
