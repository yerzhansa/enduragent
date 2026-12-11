import { renderLocalized as render, renderWithCatalog } from "./language-harness";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT_SURFACE, IDLE_FIRST_SYNC, type ChatActions } from "../src/state/chat-slice";
import { restoreManualSyncFocus, setManualSyncFocusTarget } from "../src/state/manual-sync-focus";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import { IDLE_MANUAL_SYNC } from "../src/state/sync-slice";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import {
  type ManualSyncViewState,
  toManualSyncViewState,
} from "../src/training-context/manual-sync";
import { Sidebar } from "../src/ui/sidebar/Sidebar";
import { clearTrainingRestrictionFocusRequest } from "../src/ui/settings/restriction-focus";

function stubActions(): ChatActions {
  return {
    closePlanChange: vi.fn(),
    previewPlanChange: vi.fn(),
    applyPlanChange: vi.fn(),
    submit: vi.fn(),
    chooseAttachments: vi.fn(),
    pasteAttachment: vi.fn(),
    receiveAttachmentAdmissions: vi.fn(),
    saveAttachmentDraftText: vi.fn(),
    removeAttachment: vi.fn(),
    retryAttachment: vi.fn(),
    selectAttachmentWorkout: vi.fn(),
    retryPlanCreationLoad: vi.fn(),
    startPlanCreation: vi.fn(),
    setPlanCreation: vi.fn(),
    quickChangePlanCreation: vi.fn(),
    editPlanCreationStep: vi.fn(),
    readPlanCreationLimits: vi.fn(),
    removePlanCreationLimit: vi.fn(),
    confirmPlanCreationLimits: vi.fn(),
    openPlanCreation: vi.fn(),
    openPlanCreationDiscard: vi.fn(),
    cancelPlanCreationDiscard: vi.fn(),
    confirmPlanCreationDiscard: vi.fn(),
    openPlanCreationActivate: vi.fn(),
    cancelPlanCreationActivate: vi.fn(),
    confirmPlanCreationActivate: vi.fn(),
    stop: vi.fn(),
    removeQueued: vi.fn(),
    runQueuedCommand: vi.fn(),
    retryQueuedTurn: vi.fn(),
    retry: vi.fn(),
    discardRetry: vi.fn(),
    loadEarlier: vi.fn(),
    loadLater: vi.fn(),
    loadTimelineWindow: vi.fn(),
    searchTimeline: vi.fn(),
    listTimelineDays: vi.fn(),
    retryHydration: vi.fn(),
    retryMigration: vi.fn(),
    retryFirstSync: vi.fn(),
    openOpenRouterCredits: vi.fn(),
    recheckHeldAi: vi.fn(),
    answerDecision: vi.fn(),
    skipDecision: vi.fn(),
    retryDecision: vi.fn(),
  };
}

function update(patch: Partial<Parameters<typeof useEnduragentStore.setState>[0]>): void {
  act(() => {
    useEnduragentStore.setState(patch);
  });
}

function chip(): HTMLElement {
  const element = document.querySelector("button.sync-chip");
  if (!(element instanceof HTMLElement)) throw new TypeError("sync chip missing");
  return element;
}

function headline(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-sync-headline]");
  if (element === null) throw new TypeError("sync headline missing");
  return element;
}

function chipSurface(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-sync-chip]");
  if (element === null) throw new TypeError("sync chip surface missing");
  return element;
}

function stravaDroppedActivities() {
  return {
    overall: {
      total: 67,
      visible: 5,
      restrictions: [{ reason: "source-restricted" as const, source: "STRAVA", count: 60 }],
      other: 2,
    },
    recent7Days: {
      total: 5,
      visible: 1,
      restrictions: [{ reason: "source-restricted" as const, source: "STRAVA", count: 4 }],
      other: 0,
    },
  };
}

function noDroppedActivities() {
  return {
    overall: { total: 5, visible: 5, restrictions: [], other: 0 },
    recent7Days: { total: 5, visible: 5, restrictions: [], other: 0 },
  };
}

beforeEach(() => {
  useEnduragentStore.setState({
    activeView: "chat",
    chat: EMPTY_CHAT_SURFACE,
    chatActions: stubActions(),
    training: EMPTY_TRAINING_SURFACE,
    sync: IDLE_MANUAL_SYNC,
    syncActions: null,
    onboarding: READY_ONBOARDING,
    onboardingActions: null,
    settings: EMPTY_SETTINGS_SURFACE,
    settingsPorts: null,
  });
});

afterEach(() => {
  setManualSyncFocusTarget(null);
  clearTrainingRestrictionFocusRequest();
  useEnduragentStore.setState({
    firstSync: IDLE_FIRST_SYNC,
    chat: EMPTY_CHAT_SURFACE,
    chatActions: null,
    training: EMPTY_TRAINING_SURFACE,
    sync: IDLE_MANUAL_SYNC,
    syncActions: null,
    onboarding: CLOSED_ONBOARDING,
    onboardingActions: null,
    settings: EMPTY_SETTINGS_SURFACE,
    settingsPorts: null,
    intervalsSignInRejected: false,
    intervalsSignInRequested: false,
  });
});

describe("sidebar update action", () => {
  it("appears only when an update is ready and names its version", () => {
    render(<Sidebar />);

    const hiddenStates = [
      { status: "disabled" },
      { status: "idle" },
      { status: "checking" },
      { status: "current" },
      { status: "downloading", version: "1998.7.7" },
      {
        status: "downloading",
        version: "1998.7.7",
        progress: {
          percent: 42,
          transferredBytes: 14_000_000,
          totalBytes: 33_000_000,
          bytesPerSecond: 4_200_000,
        },
      },
      { status: "preparing", version: "1998.7.7" },
      { status: "failed", stage: "check" },
      { status: "failed", stage: "download" },
    ] as const;
    for (const state of hiddenStates) {
      update({
        settings: {
          ...EMPTY_SETTINGS_SURFACE,
          update: { state, pendingAction: "none" },
        },
      });
      expect(screen.queryByText("Update available")).not.toBeInTheDocument();
    }

    update({
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        update: {
          state: { status: "downloaded", version: "1998.7.7" },
          pendingAction: "none",
        },
      },
    });

    expect(
      screen.getByRole("button", { name: "Install update version 1998.7.7" }),
    ).toHaveTextContent("Update available");
  });

  it("activates the existing updater port once", async () => {
    const user = userEvent.setup();
    const activate = vi.fn();
    useEnduragentStore.setState({
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        update: {
          state: { status: "downloaded", version: "1998.7.7" },
          pendingAction: "none",
        },
      },
      settingsPorts: { update: { activate } } as never,
    });
    render(<Sidebar />);

    await user.click(screen.getByRole("button", { name: "Install update version 1998.7.7" }));

    expect(activate).toHaveBeenCalledOnce();
  });

  it("keeps the restarting state visible, busy and inert", () => {
    useEnduragentStore.setState({
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        update: {
          state: { status: "downloaded", version: "1998.7.7" },
          pendingAction: "restarting",
        },
      },
      settingsPorts: { update: { activate: vi.fn() } } as never,
    });
    render(<Sidebar />);

    const restarting = screen.getByRole("button", {
      name: "Restarting to install update version 1998.7.7",
    });
    expect(restarting).toHaveTextContent("Restarting…");
    expect(restarting).toBeDisabled();
    expect(restarting).toHaveAttribute("aria-busy", "true");

    update({
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        update: {
          state: { status: "installing", version: "1998.7.8" },
          pendingAction: "none",
        },
      },
    });
    expect(
      screen.getByRole("button", {
        name: "Restarting to install update version 1998.7.8",
      }),
    ).toBeDisabled();
  });

  it("does not flash Restarting while a manual check finishes downloading an update", () => {
    useEnduragentStore.setState({
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        update: {
          state: { status: "downloaded", version: "1998.7.7" },
          pendingAction: "checking",
        },
      },
      settingsPorts: { update: { activate: vi.fn() } } as never,
    });
    render(<Sidebar />);

    const button = screen.getByRole("button", { name: "Install update version 1998.7.7" });
    expect(button).toHaveTextContent("Update available");
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute("aria-busy", "true");
    expect(document.querySelector(".update-announcement")).toHaveTextContent(
      "Update version 1998.7.7 is available",
    );
  });

  it("announces availability politely and respects sidebar locks", () => {
    useEnduragentStore.setState({ settingsPorts: { update: { activate: vi.fn() } } as never });
    render(<Sidebar />);

    const announcement = document.querySelector(".update-announcement");
    expect(announcement).toHaveAttribute("role", "status");
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toHaveAttribute("aria-atomic", "true");
    expect(announcement).toBeEmptyDOMElement();

    update({
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        update: {
          state: { status: "downloaded", version: "1998.7.7" },
          pendingAction: "none",
        },
      },
      onboarding: { ...CLOSED_ONBOARDING, open: true },
    });
    expect(announcement).toHaveTextContent("Update version 1998.7.7 is available");
    expect(screen.getByRole("button", { name: "Install update version 1998.7.7" })).toBeEnabled();

    update({
      onboarding: CLOSED_ONBOARDING,
      activeView: "settings",
      settings: {
        ...EMPTY_SETTINGS_SURFACE,
        savingOwners: ["synthetic-lock"],
        update: {
          state: { status: "downloaded", version: "1998.7.7" },
          pendingAction: "none",
        },
      },
    });
    expect(screen.getByRole("button", { name: "Install update version 1998.7.7" })).toBeDisabled();
  });
});

describe("sidebar information hierarchy", () => {
  it("omits redundant conversation and process-status surfaces", () => {
    render(<Sidebar />);

    expect(screen.queryByText("Conversations")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Current conversation/u })).not.toBeInTheDocument();
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(document.querySelector(".connection-status")).not.toBeInTheDocument();
  });
});

describe("sidebar styling", () => {
  it("uses local UI buttons and Tailwind without the legacy module or mono copy", async () => {
    const sources = await Promise.all(
      ["Sidebar.tsx", "SyncChip.tsx", "UpdateAvailableButton.tsx"].map((name) =>
        readFile(resolve(import.meta.dirname, "..", "src", "ui", "sidebar", name), "utf8"),
      ),
    );
    expect(sources.every((source) => source.includes("@enduragent/ui"))).toBe(true);
    expect(sources.join("\n")).not.toContain("Sidebar.module.css");
    expect(sources.join("\n")).not.toContain("font-mono");
  });
});

describe("sidebar sync chip", () => {
  it("walks the loading, synced, syncing and attention states", () => {
    render(<Sidebar />);

    expect(chip()).toHaveAttribute("data-status", "loading");
    expect(chipSurface()).toHaveClass("min-w-0");
    expect(chipSurface()).toHaveTextContent("Loading training data");
    expect(screen.getByText("Sync now")).toHaveAttribute("data-sync-action");
    expect(chip()).toHaveAccessibleName("Sync now · Loading training data");

    update({
      training: {
        ...EMPTY_TRAINING_SURFACE,
        status: "ready",
        metadata: {
          lastUpdated: "1998-07-19T08:00:00.000Z",
          lastSynced: "1998-07-19T07:55:00.000Z",
          freshness: "fresh",
          degraded: false,
        },
      },
    });
    expect(chip()).toHaveAttribute("data-status", "synced");
    expect(screen.getByText("Training data synced")).toHaveClass("sr-only");
    expect(chipSurface()).not.toHaveTextContent("1998-07-19 07:55:00 UTC");
    expect(screen.getByText("Sync")).toHaveAttribute("data-sync-action");
    expect(chip()).toHaveAccessibleName("Sync · Training data synced");

    update({ sync: toManualSyncViewState({ status: "queued", operation: 1 }) });
    expect(chip()).toHaveAttribute("data-status", "syncing");
    expect(chip()).toBeDisabled();
    expect(chipSurface()).toHaveTextContent("Sync queued.");
    expect(chipSurface().querySelector("[data-sync-action]")).toBeNull();
    expect(chip()).toHaveAccessibleName("Syncing");

    update({ sync: toManualSyncViewState({ status: "running", operation: 1 }) });
    expect(chip()).toHaveAttribute("data-status", "syncing");
    expect(chip()).toBeDisabled();
    expect(chipSurface()).toHaveTextContent("Syncing");
    expect(chipSurface()).not.toHaveTextContent("Syncing training data…");
    expect(chipSurface().querySelector("[data-sync-action]")).toBeNull();
    expect(chip()).toHaveAccessibleName("Syncing");

    update({
      sync: toManualSyncViewState({
        status: "failed",
        operation: 1,
        kind: "partial",
        retryable: true,
      }),
    });
    expect(chip()).toHaveAttribute("data-status", "attention");
    expect(chipSurface()).toHaveTextContent("Sync needs attention");
    expect(chipSurface()).toHaveTextContent("Try again");
    expect(screen.getByText("Try again")).toHaveAttribute("data-sync-action");
    expect(chip()).toHaveAccessibleName(
      "Try again · Sync needs attention · Training-data processing partially completed. Try again to finish.",
    );
  });

  it("shows completed sync success before persisted metadata refreshes", () => {
    useEnduragentStore.setState({
      training: {
        ...EMPTY_TRAINING_SURFACE,
        status: "ready",
        metadata: {
          lastUpdated: "1998-07-19T08:00:00.000Z",
          lastSynced: null,
          freshness: "fresh",
          degraded: false,
        },
      },
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 1,
        kind: "published",
        droppedActivities: noDroppedActivities(),
      }),
    });
    render(<Sidebar />);

    expect(chip()).toHaveAttribute("data-status", "synced");
    expect(chipSurface().querySelector('span[data-status="synced"]')).toHaveClass("bg-ok");
    expect(screen.getByText("Training data synced")).toHaveClass("sr-only");
    expect(chipSurface().querySelector("[data-sync-detail]")).toHaveClass("sr-only");
    expect(screen.getByText("Sync")).toHaveAttribute("data-sync-action");
    expect(chip()).toHaveAccessibleName(
      "Sync · Training data synced · Training-data check completed.",
    );
  });

  it("keeps refresh failure ahead of retained sync success", () => {
    useEnduragentStore.setState({
      training: {
        ...EMPTY_TRAINING_SURFACE,
        status: "refresh-unavailable",
        metadata: {
          lastUpdated: "1998-07-19T08:00:00.000Z",
          lastSynced: "1998-07-19T07:55:00.000Z",
          freshness: "flag",
          degraded: false,
        },
      },
    });
    render(<Sidebar />);

    expect(chip()).toHaveAttribute("data-status", "attention");
    expect(chipSurface()).toHaveTextContent("Sync needs attention");
    expect(chipSurface()).not.toHaveTextContent("Training data synced");
  });

  it("announces concise busy states and exact terminal messages once", () => {
    render(<Sidebar />);
    update({
      training: {
        ...EMPTY_TRAINING_SURFACE,
        status: "ready",
        metadata: {
          lastUpdated: "1998-07-19T08:00:00.000Z",
          lastSynced: "1998-07-19T07:55:00.000Z",
          freshness: "fresh",
          degraded: false,
        },
      },
    });

    const announcement = chipSurface().querySelector('[role="status"]');
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toHaveAttribute("aria-atomic", "true");

    const syncMessages = [
      [toManualSyncViewState({ status: "queued", operation: 1 }), "Sync queued."],
      [toManualSyncViewState({ status: "running", operation: 1 }), "Syncing"],
      [
        toManualSyncViewState({
          status: "succeeded",
          operation: 1,
          kind: "published",
          droppedActivities: noDroppedActivities(),
        }),
        "Training-data check completed.",
      ],
      [
        toManualSyncViewState({
          status: "failed",
          operation: 1,
          kind: "partial",
          retryable: true,
        }),
        "Training-data processing partially completed. Try again to finish.",
      ],
      [
        toManualSyncViewState({
          status: "failed",
          operation: 1,
          kind: "indeterminate",
          retryable: true,
        }),
        "Connection interrupted. Enduragent will check the sync again when it reconnects.",
      ],
      [
        toManualSyncViewState({
          status: "failed",
          operation: 1,
          kind: "protocol",
          retryable: false,
        }),
        "Enduragent couldn’t verify the sync result. Quit and reopen Enduragent.",
      ],
    ] satisfies ReadonlyArray<readonly [ManualSyncViewState, string]>;

    for (const [state, message] of syncMessages) {
      update({ sync: state });
      expect(announcement?.textContent).toBe(message);
      expect(chipSurface().querySelectorAll('[role="status"]')).toHaveLength(1);
      if (state.tone === "success") expect(announcement).toHaveClass("sr-only");
    }
  });

  it("keeps Strava remedy navigation independent from syncing", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    useEnduragentStore.setState({ syncActions: { request, refreshQuietly: vi.fn() } });
    render(<Sidebar />);

    update({
      training: {
        ...EMPTY_TRAINING_SURFACE,
        status: "ready",
        metadata: {
          lastUpdated: "1998-07-19T08:00:00.000Z",
          lastSynced: "1998-07-19T07:55:00.000Z",
          freshness: "fresh",
          degraded: false,
        },
      },
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 1,
        kind: "published",
        droppedActivities: stravaDroppedActivities(),
      }),
    });

    expect(chip()).toHaveAttribute("data-status", "synced");
    expect(screen.getByText("Training data synced")).toHaveClass("sr-only");
    expect(chipSurface().querySelector("[data-sync-detail]")).toHaveClass("sr-only");
    expect(chipSurface()).toHaveTextContent("60 hidden by Strava");
    expect(chipSurface()).toHaveTextContent("How to fix this");
    expect(screen.getByText("Sync")).toHaveAttribute("data-sync-action");
    expect(chipSurface()).not.toHaveTextContent("1998-07-19 07:55:00 UTC");
    expect(chip()).not.toHaveAttribute("title");
    expect(chip()).toHaveAccessibleName(
      "Sync · Training data synced · Training-data check completed. Strava does not allow third-party AI tools to use data from its API, so 60 activities aren’t included.",
    );
    expect(
      chip().querySelector("a, button, input, select, textarea, [role='button'], [tabindex]"),
    ).toBeNull();

    const link = screen.getByRole("link", {
      name: "60 hidden by Strava. How to fix this",
    });
    expect(link).toHaveAttribute("href", "#strava-restricted-activities");
    expect(link).toHaveAttribute("data-slot", "info-tooltip-trigger");
    await user.hover(link);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="info-tooltip-content"]')).not.toBeNull();
    });
    expect(screen.getByText("60 activities hidden by Strava")).toBeInTheDocument();
    const popup = document.querySelector<HTMLElement>('[data-slot="info-tooltip-content"]');
    const help = screen.getByRole("link", { name: "How to get those rides" });
    expect(help).toHaveAttribute("href", "https://enduragent.icu/help/strava");
    expect(help).toHaveAttribute("target", "_blank");
    expect(popup?.contains(help)).toBe(true);

    await user.click(link);
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(request).not.toHaveBeenCalled();

    clearTrainingRestrictionFocusRequest();
    update({ activeView: "chat" });
    chip().focus();
    await user.tab();
    expect(link).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(request).not.toHaveBeenCalled();

    clearTrainingRestrictionFocusRequest();
    update({ activeView: "chat" });
    fireEvent.pointerDown(link, { pointerType: "touch" });
    fireEvent.click(link, { detail: 1 });
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(request).not.toHaveBeenCalled();

    clearTrainingRestrictionFocusRequest();
    update({
      activeView: "chat",
      sync: {
        ...toManualSyncViewState({ status: "running", operation: 2 }),
        droppedActivities: stravaDroppedActivities(),
      },
    });
    expect(chip()).toBeDisabled();
    expect(link).toBeEnabled();
    await user.click(link);
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(request).not.toHaveBeenCalled();

    update({
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 2,
        kind: "no-change",
        droppedActivities: {
          overall: { total: 5, visible: 5, restrictions: [], other: 0 },
          recent7Days: { total: 5, visible: 5, restrictions: [], other: 0 },
        },
      }),
    });
    expect(chipSurface()).toHaveTextContent("Sync finished.");
    expect(chipSurface()).not.toHaveTextContent("1998-07-19 07:55:00 UTC");
    expect(chip()).not.toHaveAttribute("title");
    expect(chipSurface().querySelector('[data-slot="info-tooltip-trigger"]')).toBeNull();
  });

  it("reports never-synced and unavailable training data honestly", () => {
    render(<Sidebar />);

    update({ training: { ...EMPTY_TRAINING_SURFACE, status: "ready" } });
    expect(chip()).toHaveAttribute("data-status", "never");
    expect(chipSurface()).toHaveTextContent("Not synced yet");
    expect(screen.getByText("Sync now")).toHaveAttribute("data-sync-action");
    expect(chip()).toHaveAccessibleName("Sync now · Not synced yet");

    update({ training: { ...EMPTY_TRAINING_SURFACE, status: "unavailable" } });
    expect(chip()).toHaveAttribute("data-status", "unavailable");
    expect(chipSurface()).toHaveTextContent("Training data unavailable");
    expect(screen.getByText("Sync now")).toHaveAttribute("data-sync-action");
    expect(chip()).toHaveAccessibleName("Sync now · Training data unavailable");
  });

  it("requests a manual sync and restores keyboard focus to the activator", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    useEnduragentStore.setState({ syncActions: { request, refreshQuietly: vi.fn() } });
    render(<Sidebar />);

    await user.click(chip());
    expect(request).toHaveBeenNthCalledWith(1, "pointer");
    act(() => {
      chip().blur();
    });
    restoreManualSyncFocus();
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(chip());
    expect(request).toHaveBeenNthCalledWith(2, "keyboard");
    restoreManualSyncFocus();
    expect(document.activeElement).toBe(chip());
  });

  it("restores keyboard focus to the chip wrapper when the activator becomes disabled", () => {
    const request = vi.fn();
    useEnduragentStore.setState({ syncActions: { request, refreshQuietly: vi.fn() } });
    render(<Sidebar />);

    fireEvent.click(chip());
    expect(request).toHaveBeenCalledWith("keyboard");
    update({ sync: toManualSyncViewState({ status: "running", operation: 1 }) });
    act(() => {
      chip().blur();
      restoreManualSyncFocus();
    });

    expect(chip()).toBeDisabled();
    expect(chipSurface()).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(chipSurface());
  });

  it("stays inert until the sync controller is bound", () => {
    render(<Sidebar />);

    expect(chip()).toBeDisabled();
  });

  it("Board 6a: says Syncing rides… while the first sync runs, with no action", () => {
    useEnduragentStore.setState({ syncActions: { request: vi.fn(), refreshQuietly: vi.fn() } });
    render(<Sidebar />);
    update({
      firstSync: { status: "syncing" },
      training: { ...EMPTY_TRAINING_SURFACE, status: "ready" },
      sync: toManualSyncViewState({ status: "running", operation: 1 }),
    });

    expect(chip()).toHaveAttribute("data-status", "syncing-rides");
    expect(headline()).toHaveTextContent(/^Syncing rides…$/u);
    expect(chipSurface().querySelector("[data-sync-detail]")).toHaveClass("sr-only");
    expect(chipSurface().querySelector("[data-sync-action]")).toBeNull();
    expect(chip()).toHaveAccessibleName("Syncing rides…");

    update({ firstSync: { status: "ready" }, sync: IDLE_MANUAL_SYNC });
    expect(chip()).toHaveAttribute("data-status", "never");
    expect(chipSurface()).toHaveTextContent("Not synced yet");
  });

  it("Boards 1 and 6b: says No training data yet with nothing to sync, with or without an AI", () => {
    useEnduragentStore.setState({ syncActions: { request: vi.fn(), refreshQuietly: vi.fn() } });
    render(<Sidebar />);
    for (const provider of [false, true]) {
      update({
        onboarding: { ...READY_ONBOARDING, readiness: { provider, trainingData: false } },
        training: { ...EMPTY_TRAINING_SURFACE, status: "ready" },
      });
      expect(chip()).toHaveAttribute("data-status", "no-data");
      expect(headline()).toHaveTextContent(/^No training data yet$/u);
      expect(chipSurface().querySelector("[data-sync-detail]")).toHaveClass("sr-only");
      expect(chipSurface().querySelector("[data-sync-action]")).toBeNull();
      expect(chip(), "nothing to sync yet").toBeDisabled();
    }

    update({
      onboarding: {
        ...READY_ONBOARDING,
        readiness: { provider: true, trainingData: false },
        wizard: {
          ...READY_ONBOARDING.wizard,
          credentialStatus: {
            ...READY_ONBOARDING.wizard.credentialStatus,
            "intervals-icu": "configured",
          },
        },
      },
    });
    expect(
      chip(),
      "an intervals.icu account that is not working keeps its sync states",
    ).toHaveAttribute("data-status", "never");
    expect(chip()).toBeEnabled();

    update({ onboarding: READY_ONBOARDING });
    expect(chip()).toHaveAttribute("data-status", "never");
    expect(chip()).toBeEnabled();
  });
});

describe("sidebar setup gating", () => {
  it("does not repeat setup readiness in the resident sidebar", () => {
    render(<Sidebar />);
    expect(document.querySelector("[data-sidebar-setup-readiness]")).toBeNull();
    expect(document.querySelector("[data-sidebar-setup-dot]")).toBeNull();
    expect(screen.queryByText("Ready")).toBeNull();
    expect(screen.queryByText("Waiting for setup")).toBeNull();
    expect(screen.queryByText("Checking setup…")).toBeNull();
  });

  it("has no Setup destination and keeps non-chat destinations usable", async () => {
    const user = userEvent.setup();
    useEnduragentStore.setState({ onboarding: CLOSED_ONBOARDING });
    render(<Sidebar />);

    expect(screen.queryByRole("button", { name: "Setup" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Calendar" }));
    expect(useEnduragentStore.getState().activeView).toBe("calendar");
  });
});

it("reads navigation and accessible labels from the selected language catalog", async () => {
  const settings = useEnduragentStore.getState().settings;
  useEnduragentStore.setState({
    settings: { ...settings, language: { status: "ready", value: "it" } },
  });
  await renderWithCatalog(<Sidebar />, {
    sidebar: {
      navigation: "Navigazione principale",
      views: { calendar: "Calendario" },
      sync: {
        headline: { loading: "Caricamento allenamenti" },
        action: { now: "Sincronizza ora" },
      },
    },
  });
  expect(screen.getByRole("navigation", { name: "Navigazione principale" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Calendario" })).toBeInTheDocument();
  expect(screen.getByText("Caricamento allenamenti")).toBeInTheDocument();
  expect(screen.getByText("Sincronizza ora")).toBeInTheDocument();
  useEnduragentStore.setState({ settings });
});

describe("Intervals.icu sign-in renewal in the sync chip", () => {
  const CONNECTED_ONBOARDING = {
    ...READY_ONBOARDING,
    wizard: {
      ...READY_ONBOARDING.wizard,
      credentialStatus: {
        ...READY_ONBOARDING.wizard.credentialStatus,
        "intervals-icu": "configured",
      },
    },
  } as const;

  it("shows the amber sign-in headline and a Sign in again link that opens sign-in in Settings", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    const connectTrainingData = vi.fn();
    useEnduragentStore.setState({
      syncActions: { request, refreshQuietly: vi.fn() },
      onboarding: CONNECTED_ONBOARDING,
      onboardingActions: { connectTrainingData } as never,
      intervalsSignInRejected: true,
      sync: toManualSyncViewState({
        status: "failed",
        operation: 1,
        kind: "operation",
        retryable: true,
      }),
    });
    render(<Sidebar />);

    expect(chip()).toHaveAttribute("data-status", "attention");
    expect(chipSurface().querySelector('span[data-status="attention"]')).toHaveClass("bg-warn");
    expect(chipSurface().querySelector("[data-sync-headline]")).toHaveTextContent(
      "Intervals.icu needs you to sign in again",
    );
    expect(chipSurface().querySelector("[data-sync-detail]")).toHaveTextContent(
      "Intervals.icu needs you to sign in again",
    );
    expect(chipSurface().querySelector("[data-sync-action]")).toBeNull();
    expect(chipSurface()).not.toHaveTextContent("couldn’t complete the training-data check");

    await user.click(screen.getByRole("button", { name: "Sign in again" }));

    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(useEnduragentStore.getState().intervalsSignInRequested).toBe(true);
    expect(connectTrainingData).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("asks a pasted-key athlete to sign in, with no failure detail", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    const connectTrainingData = vi.fn();
    useEnduragentStore.setState({
      syncActions: { request, refreshQuietly: vi.fn() },
      onboarding: {
        ...CONNECTED_ONBOARDING,
        wizard: {
          ...CONNECTED_ONBOARDING.wizard,
          credentialRuntimeStatus: {
            ...CONNECTED_ONBOARDING.wizard.credentialRuntimeStatus,
            "intervals-icu": "retired",
          },
        },
      },
      onboardingActions: { connectTrainingData } as never,
      sync: toManualSyncViewState({
        status: "failed",
        operation: 1,
        kind: "not-in-use",
        retryable: true,
      }),
    });
    render(<Sidebar />);

    expect(chip()).toHaveAttribute("data-status", "attention");
    expect(chipSurface().querySelector("[data-sync-headline]")).toHaveTextContent(
      "Sign in to Intervals.icu to keep syncing",
    );
    expect(chipSurface().querySelector("[data-sync-detail]")).toHaveTextContent(
      "Sign in to Intervals.icu to keep syncing",
    );
    expect(chipSurface().querySelector("[data-sync-action]")).toBeNull();
    expect(chipSurface().querySelector("[data-sync-sign-in-again]")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(useEnduragentStore.getState().intervalsSignInRequested).toBe(true);
    expect(connectTrainingData).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the normal sync states while syncing, after reconnecting, or when not connected", () => {
    useEnduragentStore.setState({
      onboarding: CONNECTED_ONBOARDING,
      intervalsSignInRejected: true,
      sync: toManualSyncViewState({ status: "running", operation: 2 }),
    });
    render(<Sidebar />);
    expect(chip()).toHaveAttribute("data-status", "syncing");
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();

    update({ sync: IDLE_MANUAL_SYNC, intervalsSignInRejected: false });
    expect(chip()).not.toHaveAttribute("data-status", "attention");
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();

    update({ intervalsSignInRejected: true, onboarding: READY_ONBOARDING });
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
    expect(chipSurface()).not.toHaveTextContent("needs you to sign in again");
  });
});
