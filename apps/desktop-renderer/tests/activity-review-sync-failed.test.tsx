import { renderLocalized as render } from "./language-harness";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import type { ActivityReviewRead } from "../src/activity-review/rides";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { IDLE_MANUAL_SYNC, type SyncActions } from "../src/state/sync-slice";
import {
  toManualSyncViewState,
  type ManualSyncViewState,
} from "../src/training-context/manual-sync";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { TODAY, ride, rides } from "./activity-review-fixture";

const FAILED_AT = new Date(1998, 7, 20, 13, 12).getTime();
const FAILED = {
  ...toManualSyncViewState({ status: "failed", operation: 1, kind: "operation", retryable: true }),
  failedAtMs: FAILED_AT,
};
const RETRYING = {
  ...toManualSyncViewState({ status: "running", operation: 2 }),
  failedAtMs: FAILED_AT,
};
const SUCCEEDED = toManualSyncViewState({
  status: "succeeded",
  operation: 2,
  kind: "published",
  droppedActivities: {
    overall: { total: 0, visible: 0, restrictions: [], other: 0 },
    recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
  },
});
const SAYS =
  "intervals.icu did not answer at 1:12 PM. Your earlier rides and reviews are still here.";

function twoRides(): ActivityReviewRead {
  return rides(
    [
      ride("a", TODAY, { name: "Café ride", durationS: 3_300 }),
      ride("b", 19980816, { name: "Easy spin", durationS: 1_200 }),
    ],
    null,
  );
}

function syncActions(): SyncActions {
  return { request: vi.fn(), refreshQuietly: vi.fn() };
}

function show(
  sync: ManualSyncViewState,
  options: {
    readonly read?: ActivityReviewRead;
    readonly signInRejected?: boolean;
    readonly pastedKey?: boolean;
  } = {},
): SyncActions {
  const actions = syncActions();
  act(() => {
    useEnduragentStore.setState({
      activeView: "activity-review",
      activityReview: {
        kind: "ready",
        read: options.read ?? twoRides(),
        selectedId: null,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      sync,
      syncActions: actions,
      intervalsSignInRejected: options.signInRejected ?? false,
      onboarding: {
        ...READY_ONBOARDING,
        wizard: {
          ...READY_ONBOARDING.wizard,
          credentialStatus: {
            ...READY_ONBOARDING.wizard.credentialStatus,
            "intervals-icu": "configured",
          },
          credentialRuntimeStatus: {
            ...READY_ONBOARDING.wizard.credentialRuntimeStatus,
            "intervals-icu": options.pastedKey === true ? "retired" : "active",
          },
        },
      },
    });
  });
  return actions;
}

function panel(): HTMLElement | null {
  return screen.queryByText(SAYS)?.closest("[data-sync-failed]") ?? null;
}

function shownPanel(): HTMLElement {
  const shown = panel();
  if (shown === null) throw new TypeError("no Sync failed panel");
  return shown;
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      sync: IDLE_MANUAL_SYNC,
      syncActions: null,
      intervalsSignInRejected: false,
      intervalsSignInRequested: false,
      activeView: "chat",
      onboarding: READY_ONBOARDING,
    });
  });
});

describe("Sync failed on Activity review", () => {
  it("shows when the last sync failed, above the list and the ride, and Retry syncs again", async () => {
    const user = userEvent.setup();
    const actions = show(FAILED);
    render(<ActivityReviewView />);
    const shown = shownPanel();
    const list = screen.getByRole("navigation", { name: "Activities" });
    const detail = screen.getByRole("heading", { name: "Café ride", level: 2 });
    expect(shown.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(shown.compareDocumentPosition(detail)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(shown.contains(list)).toBe(false);
    expect(within(shown).queryByRole("button", { name: "Sign in again in Settings" })).toBeNull();

    await user.click(within(shown).getByRole("button", { name: "Retry" }));
    expect(actions.request).toHaveBeenCalledWith("pointer");
    fireEvent.click(within(shown).getByRole("button", { name: "Retry" }));
    expect(actions.request).toHaveBeenLastCalledWith("keyboard");
  });

  it("links to Settings only while intervals.icu needs a new sign-in", async () => {
    const user = userEvent.setup();
    show(FAILED, { signInRejected: true });
    render(<ActivityReviewView />);
    const shown = shownPanel();
    expect(within(shown).getByRole("button", { name: "Retry" })).toBeEnabled();
    await user.click(within(shown).getByRole("button", { name: "Sign in again in Settings" }));
    expect(useEnduragentStore.getState().activeView).toBe("settings");
  });

  it("stays with Retry off while the next sync runs, and goes once a sync succeeds", () => {
    show(RETRYING);
    const view = render(<ActivityReviewView />);
    const shown = shownPanel();
    expect(within(shown).getByRole("button", { name: "Retry" })).toBeDisabled();

    show(SUCCEEDED);
    view.rerender(<ActivityReviewView />);
    expect(panel()).toBeNull();
    expect(screen.queryByText(/did not answer/u)).toBeNull();
    expect(screen.getByRole("heading", { name: "Café ride", level: 2 })).toBeInTheDocument();
  });

  it("does not show before any sync failed, or when there are no rides to keep", () => {
    show(IDLE_MANUAL_SYNC);
    const view = render(<ActivityReviewView />);
    expect(screen.queryByText(/did not answer/u)).toBeNull();

    show(FAILED, { read: rides([], null) });
    view.rerender(<ActivityReviewView />);
    expect(screen.queryByText(/did not answer/u)).toBeNull();
  });
});

describe("pasted API key notice on Activity review", () => {
  const NOTICE =
    "Sync is paused: pasted API keys no longer work. Sign in with Intervals.icu to keep syncing. Your rides and reviews stay here.";
  const NOT_IN_USE = {
    ...toManualSyncViewState({
      status: "failed",
      operation: 1,
      kind: "not-in-use",
      retryable: true,
    }),
    failedAtMs: FAILED_AT,
  };

  function notice(): HTMLElement | null {
    return document.querySelector<HTMLElement>("[data-pasted-key-notice]");
  }

  it("replaces Sync failed with a calm notice above the kept rides", async () => {
    const user = userEvent.setup();
    const actions = show(NOT_IN_USE, { pastedKey: true });
    render(<ActivityReviewView />);
    const shown = notice();
    if (shown === null) throw new TypeError("no pasted key notice");
    expect(shown).toHaveAttribute("role", "status");
    expect(shown).toHaveTextContent(NOTICE);
    expect(shown).toHaveClass("border-line", "bg-surface");
    expect(document.querySelector("[data-sync-failed]")).toBeNull();
    expect(screen.queryByText(/did not answer/u)).toBeNull();
    const list = screen.getByRole("navigation", { name: "Activities" });
    expect(shown.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole("heading", { name: "Café ride", level: 2 })).toBeInTheDocument();

    await user.click(within(shown).getByRole("button", { name: "Sign in" }));

    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(useEnduragentStore.getState().intervalsSignInRequested).toBe(true);
    expect(actions.request).not.toHaveBeenCalled();
  });

  it("shows above the empty list too, and not once sign-in replaces the key", () => {
    show(IDLE_MANUAL_SYNC, { read: rides([], null), pastedKey: true });
    const view = render(<ActivityReviewView />);
    expect(notice()).toHaveTextContent(NOTICE);

    show(IDLE_MANUAL_SYNC, { read: rides([], null) });
    view.rerender(<ActivityReviewView />);
    expect(notice()).toBeNull();
  });
});
