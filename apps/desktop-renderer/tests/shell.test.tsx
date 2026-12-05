import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../src/app/Shell";
import { loadSettingsView } from "../src/app/views";
import type { OnboardingController } from "../src/onboarding/controller";
import type { CredentialSettingsState } from "../src/settings/credential-controller";
import { EMPTY_CHAT_SURFACE, type ChatActions } from "../src/state/chat-slice";
import { resetChatStream } from "../src/state/chat-stream";
import {
  CLOSED_ONBOARDING,
  READY_ONBOARDING,
  setupBlocked,
  setupRequired,
  setupSurfaceOnScreen,
} from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { IDLE_MANUAL_SYNC } from "../src/state/sync-slice";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { toManualSyncViewState } from "../src/training-context/manual-sync";
import {
  clearTrainingRestrictionFocusRequest,
  requestTrainingRestrictionFocus,
  takeTrainingRestrictionFocusRequest,
} from "../src/ui/settings/restriction-focus";
import { renderWithLanguage, renderWithCatalog } from "./language-harness";

const REPAIR_REQUIRED_CREDENTIALS: CredentialSettingsState = {
  status: "ready",
  entries: [],
  providerStatuses: [],
  confirmation: null,
  announcement: "That saved key could not be used. Enter it again to continue.",
  recovery: { state: "ready", unverifiedEnvelopes: 0 },
  repairCredential: "anthropic",
  recoveryAvailable: false,
  focus: null,
};

const REQUIRED_ONBOARDING = Object.freeze({
  ...CLOSED_ONBOARDING,
  open: true,
  initialized: true,
  loading: false,
  completionRequired: true,
});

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
    retryHydration: vi.fn(),
    openNewConversation: vi.fn(),
    cancelNewConversation: vi.fn(),
    confirmNewConversation: vi.fn(),
    checkNewConversation: vi.fn(),
    retryFirstSync: vi.fn(),
    openOpenRouterCredits: vi.fn(),
    answerDecision: vi.fn(),
    skipDecision: vi.fn(),
    retryDecision: vi.fn(),
  };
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

async function preloadLazyViews(): Promise<void> {
  await Promise.all([
    import("../src/ui/archive/ArchiveView"),
    import("../src/ui/calendar/CalendarView"),
    import("../src/ui/activity-review/ActivityReviewView"),
    loadSettingsView(),
  ]);
}

describe("shell", () => {
  beforeAll(preloadLazyViews);

  beforeEach(() => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
    useEnduragentStore.setState({
      activeView: "chat",
      runtimeReady: true,
      chat: { ...EMPTY_CHAT_SURFACE, newConversationUnavailable: false },
      chatActions: stubActions(),
      training: EMPTY_TRAINING_SURFACE,
      sync: IDLE_MANUAL_SYNC,
      syncActions: null,
      onboarding: READY_ONBOARDING,
      onboardingActions: null,
      onboardingStartupSettled: true,
      planLibrary: { status: "loading", value: null },
      settings: {
        ...useEnduragentStore.getState().settings,
        savingOwners: [],
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useEnduragentStore.setState({
      chat: EMPTY_CHAT_SURFACE,
      chatActions: null,
      training: EMPTY_TRAINING_SURFACE,
      sync: IDLE_MANUAL_SYNC,
      syncActions: null,
      onboarding: CLOSED_ONBOARDING,
      onboardingActions: null,
      onboardingStartupSettled: false,
      planLibrary: { status: "loading", value: null },
      settings: {
        ...useEnduragentStore.getState().settings,
        credentials: { status: "closed" },
        savingOwners: [],
      },
    });
    clearTrainingRestrictionFocusRequest();
    resetChatStream();
  });

  it("renders the sidebar and the chat region by default", async () => {
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(screen.getByText("Enduragent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByLabelText("Coaching conversation")).toBeInTheDocument();
    expect(document.querySelector("div.thread")).not.toBeNull();
    expect(document.querySelector("div.composer-wrap")).not.toBeNull();
    expect(document.querySelector("textarea#message")).not.toBeNull();
    expect(document.querySelector("button.sync-chip")).not.toBeNull();
    expect(document.querySelector("[data-sidebar-setup-readiness]")).toBeNull();
    expect(screen.getByRole("heading", { name: "Chat" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide training context" })).toBeInTheDocument();
    expect(document.querySelector('[data-view="chat"]')).not.toBeNull();
    expect(document.querySelector('[data-onboarding="settled"]')).not.toBeNull();
    expect(document.querySelector("[data-setup-host]")).toBeNull();
    expect(document.querySelector('[data-shell="app"]')).not.toBeNull();
  });

  it("retires the training drawer, data spine and topbar strip", async () => {
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(document.querySelector('.drawer[aria-label="Training data"]')).toBeNull();
    expect(document.querySelector(".data-spine")).toBeNull();
    expect(document.querySelector("header.topbar")).toBeNull();
    expect(document.querySelector(".setup-button")).toBeNull();
  });

  it("signals boot readiness once", async () => {
    const onReady = vi.fn<() => void>();

    const { rerender } = await renderWithLanguage(<Shell onReady={onReady} />);
    rerender(<Shell onReady={onReady} />);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("switches the main region between the registered views", async () => {
    const user = userEvent.setup();
    await renderWithLanguage(<Shell onReady={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Past chats" }));
    expect(await screen.findByRole("region", { name: "Past chats" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Calendar" }));
    expect(await screen.findByRole("region", { name: "Calendar" })).toBeInTheDocument();
    expect(document.querySelector("div.thread")).not.toBeNull();
    const conversation = screen.getByLabelText("Coaching conversation");
    expect(conversation.closest(".hidden")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Calendar" }).querySelector("div.thread")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Activity review" }));
    expect(await screen.findByRole("region", { name: "Activity review" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("region", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "App palette" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Chat" }));
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
    });
    expect(screen.getByLabelText("Coaching conversation")).toBeInTheDocument();
  });

  it("keeps focus on the Calendar navigation button while switching views", async () => {
    const user = userEvent.setup();
    await renderWithLanguage(<Shell onReady={() => {}} />);
    const calendarButton = screen.getByRole("button", { name: "Calendar" });

    await user.click(calendarButton);
    await screen.findByRole("region", { name: "Calendar" });

    expect(calendarButton).toHaveFocus();
  });

  it("moves focus from the Calendar to the Settings action card", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    useEnduragentStore.setState({
      activeView: "calendar",
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 1,
        kind: "published",
        droppedActivities: stravaDroppedActivities(),
      }),
      syncActions: { request, refreshQuietly: vi.fn() },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);
    expect(await screen.findByRole("region", { name: "Calendar" })).toBeInTheDocument();

    const remedy = screen.getByRole("link", {
      name: "60 hidden by Strava. How to fix this",
    });
    remedy.focus();
    await user.keyboard("{Enter}");

    const settings = await screen.findByRole("region", { name: "Settings" });
    const card = await waitFor(() => {
      const element = settings.querySelector<HTMLElement>("#strava-restricted-activities");
      expect(element).not.toBeNull();
      return element;
    });
    await waitFor(() => {
      expect(card).toHaveFocus();
    });
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(request).not.toHaveBeenCalled();
  });

  it("focuses the Settings action card when saving keeps Settings active", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    useEnduragentStore.setState({
      activeView: "settings",
      settings: {
        ...useEnduragentStore.getState().settings,
        savingOwners: ["session"],
      },
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 1,
        kind: "published",
        droppedActivities: stravaDroppedActivities(),
      }),
      syncActions: { request, refreshQuietly: vi.fn() },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    const settings = await screen.findByRole("region", { name: "Settings" });
    await user.click(screen.getByRole("link", { name: "60 hidden by Strava. How to fix this" }));

    const card = await waitFor(() => {
      const element = settings.querySelector<HTMLElement>("#strava-restricted-activities");
      expect(element).not.toBeNull();
      return element;
    });
    await waitFor(() => {
      expect(card).toHaveFocus();
    });
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(takeTrainingRestrictionFocusRequest()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("drops an unconsumed repair-focus request when navigation leaves Settings", async () => {
    const user = userEvent.setup();
    useEnduragentStore.setState({
      activeView: "settings",
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 1,
        kind: "published",
        droppedActivities: stravaDroppedActivities(),
      }),
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);
    await screen.findByRole("region", { name: "Settings" });

    requestTrainingRestrictionFocus();
    await user.click(screen.getByRole("button", { name: "Calendar" }));
    await screen.findByRole("region", { name: "Calendar" });

    expect(takeTrainingRestrictionFocusRequest()).toBe(false);
  });

  it("keeps the chat surface mounted while another view is shown", async () => {
    const user = userEvent.setup();
    const onReady = vi.fn<() => void>();
    await renderWithLanguage(<Shell onReady={onReady} />);
    const thread = document.querySelector("div.thread");
    const noticeHost = document.querySelector("div.chat-notice-host");

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("region", { name: "Settings" });

    expect(thread?.isConnected).toBe(true);
    expect(noticeHost?.isConnected).toBe(true);
    expect(document.querySelector("textarea#message")).not.toBeNull();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("keeps a neutral shell while the setup decision is unknown", async () => {
    useEnduragentStore.setState({ onboarding: CLOSED_ONBOARDING });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(setupRequired(useEnduragentStore.getState())).toBe(false);
    expect(setupBlocked(useEnduragentStore.getState())).toBe(true);
    expect(document.querySelector('[data-shell="unknown"]')).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Checking setup…");
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(document.querySelector("[data-setup-host]")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    expect(screen.queryByLabelText("Coaching conversation")).toBeNull();
    expect(document.querySelector("textarea#message")).toBeNull();
  });

  it("keeps an initialized state without a committed setup load neutral", async () => {
    useEnduragentStore.setState({
      activeView: "calendar",
      onboarding: { ...CLOSED_ONBOARDING, open: true, initialized: true, loading: false },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(document.querySelector('[data-shell="unknown"]')).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Checking setup…");
    expect(document.querySelector("[data-setup-host]")).toBeNull();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    expect(document.querySelector("textarea#message")).toBeNull();
  });

  it("keeps the known app shell mounted while setup status refreshes", async () => {
    useEnduragentStore.setState({
      onboarding: { ...READY_ONBOARDING, loading: true },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(setupRequired(useEnduragentStore.getState())).toBe(false);
    expect(setupBlocked(useEnduragentStore.getState())).toBe(false);
    expect(document.querySelector('[data-shell="app"]')).not.toBeNull();
    expect(document.querySelector('[data-setup-host="gate"]')).toBeNull();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
    expect(screen.getByLabelText("Message your coach")).toBeEnabled();
  });

  it("keeps the known app shell mounted when a refresh becomes unavailable", async () => {
    useEnduragentStore.setState({
      onboarding: { ...READY_ONBOARDING, loadUnavailable: true },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(document.querySelector('[data-shell="app"]')).not.toBeNull();
    expect(document.querySelector('[data-setup-host="gate"]')).toBeNull();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
    expect(screen.getByLabelText("Message your coach")).toBeEnabled();
  });

  it("routes an unavailable initial decision to the setup recovery gate", async () => {
    useEnduragentStore.setState({
      onboarding: {
        ...CLOSED_ONBOARDING,
        open: true,
        initialized: true,
        loading: false,
        loadUnavailable: true,
      },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(document.querySelector('[data-shell="gate"]')).not.toBeNull();
    expect(document.querySelector('[data-setup-host="gate"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry setup status" })).toBeEnabled();
    expect(document.querySelector("[data-setup-readiness]")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    expect(document.querySelector("textarea#message")).toBeNull();
  });

  it("replaces the shell with the setup gate while setup is required", async () => {
    useEnduragentStore.setState({ onboarding: REQUIRED_ONBOARDING });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(setupRequired(useEnduragentStore.getState())).toBe(true);
    expect(setupBlocked(useEnduragentStore.getState())).toBe(true);
    expect(document.querySelectorAll('[data-setup-host="gate"]')).toHaveLength(1);
    expect(document.querySelectorAll("#setup-panel-title")).toHaveLength(1);
    expect(document.querySelector('[data-shell="gate"]')).not.toBeNull();

    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    expect(screen.queryByLabelText("Coaching conversation")).toBeNull();
    expect(document.querySelector("div.thread")).toBeNull();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    expect(document.querySelector("textarea#message")).toBeNull();
  });

  it("ignores the persisted destination while setup is required", async () => {
    useEnduragentStore.setState({
      activeView: "calendar",
      onboarding: REQUIRED_ONBOARDING,
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(setupSurfaceOnScreen(useEnduragentStore.getState())).toBe(true);
    expect(screen.queryByRole("region", { name: "Calendar" })).toBeNull();
    expect(document.querySelector('[data-setup-host="gate"]')).not.toBeNull();
    expect(document.querySelector('[data-view="calendar"]')).not.toBeNull();
    expect(document.querySelector('[data-view="setup"]')).toBeNull();
    expect(document.querySelector("[data-sidebar-setup-readiness]")).toBeNull();
    expect(useEnduragentStore.getState().activeView).toBe("calendar");
  });

  it("holds the gate even when the stored destination is Settings", async () => {
    useEnduragentStore.setState({
      activeView: "settings",
      onboarding: REQUIRED_ONBOARDING,
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
    expect(document.querySelector('[data-setup-host="gate"]')).not.toBeNull();
    expect(document.querySelector('[data-setup-host="settings"]')).toBeNull();
    expect(document.querySelector('[data-view="setup"]')).toBeNull();
  });

  it.each([
    {
      activeView: "chat" as const,
      focusTarget: () => screen.getByLabelText("Message your coach"),
    },
    {
      activeView: "settings" as const,
      focusTarget: () => screen.getByRole("heading", { name: "Setup", level: 2 }),
    },
  ])(
    "hands focus to the preserved $activeView view after setup finishes",
    async ({ activeView, focusTarget }) => {
      const user = userEvent.setup();
      const finish = vi.fn(() => {
        useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
      });
      useEnduragentStore.setState({
        activeView,
        onboarding: {
          ...READY_ONBOARDING,
          open: true,
          completionRequired: true,
        },
        onboardingActions: {
          finish,
          openRouter: { checkCredits: () => undefined, dismiss: () => undefined },
        } as unknown as OnboardingController,
      });
      await renderWithLanguage(<Shell onReady={() => {}} />);
      const gate = document.querySelector('[data-setup-host="gate"]');

      await user.click(screen.getByRole("button", { name: "Start coaching" }));

      expect(finish).toHaveBeenCalledOnce();
      expect(useEnduragentStore.getState().activeView).toBe(activeView);
      await waitFor(() => {
        expect(gate).not.toBeInTheDocument();
        expect(focusTarget()).toHaveFocus();
      });
    },
  );

  it("offers no dismiss, skip or close control on the gate", async () => {
    useEnduragentStore.setState({ onboarding: REQUIRED_ONBOARDING });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    const gate = document.querySelector('[data-setup-host="gate"]');
    if (!(gate instanceof HTMLElement)) throw new TypeError("setup gate missing");
    expect(screen.queryByRole("dialog")).toBeNull();
    for (const label of ["Dismiss", "Skip", "Close", "Cancel setup", "Later"]) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    }
    expect(fireEvent.keyDown(gate, { key: "Escape" })).toBe(true);
    expect(document.querySelector('[data-setup-host="gate"]')).not.toBeNull();
  });

  it("holds the gate at three ready until setup completion is acknowledged", async () => {
    const onReady = vi.fn<() => void>();
    useEnduragentStore.setState({ onboarding: REQUIRED_ONBOARDING });
    await renderWithLanguage(<Shell onReady={onReady} />);

    expect(document.querySelector('[data-setup-host="gate"]')).not.toBeNull();

    act(() => {
      useEnduragentStore.setState({
        onboarding: {
          ...READY_ONBOARDING,
          open: true,
          completionRequired: true,
        },
      });
    });

    expect(document.querySelector('[data-setup-host="gate"]')).not.toBeNull();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();

    act(() => {
      useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    });

    expect(document.querySelector("[data-setup-host]")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(document.querySelector("div.thread")).not.toBeNull();
    expect(document.querySelector("textarea#message")).not.toBeNull();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("keeps credential repair reachable on the gate for a non-Intervals credential", async () => {
    useEnduragentStore.setState({
      onboarding: READY_ONBOARDING,
      settings: {
        ...useEnduragentStore.getState().settings,
        credentials: REPAIR_REQUIRED_CREDENTIALS,
      },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    const gate = document.querySelector('[data-setup-host="gate"]');
    expect(gate).not.toBeNull();
    const feedback = gate?.querySelector("[data-credential-feedback]");
    expect(feedback).not.toBeNull();
    expect(screen.getByRole("button", { name: "Reload credential status" })).toBeEnabled();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
  });

  it("preserves global reset uncertainty when settings panes close", () => {
    useEnduragentStore.getState().patchSettings({
      credentials: { status: "closed", resetUncertain: true },
    });

    useEnduragentStore.getState().closeSettingsPanes();

    expect(useEnduragentStore.getState().settings.credentials).toEqual({
      status: "closed",
      resetUncertain: true,
    });
  });

  it("keeps a retrying credential repair through pane close without raising the gate", async () => {
    const requireCompletion = vi.fn();
    useEnduragentStore.getState().bindOnboardingActions({
      requireCompletion,
      openRouter: { dismiss: () => undefined },
    } as unknown as OnboardingController);
    useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    act(() => {
      useEnduragentStore.getState().patchSettings({
        credentials: {
          status: "closed",
          repairCredential: { retrying: "anthropic", failedResends: 0 },
        },
      });
      useEnduragentStore.getState().closeSettingsPanes();
    });

    expect(useEnduragentStore.getState().settings.credentials).toEqual({
      status: "closed",
      repairCredential: { retrying: "anthropic", failedResends: 0 },
    });
    expect(requireCompletion).not.toHaveBeenCalled();
    expect(document.querySelector('[data-shell="app"]')).not.toBeNull();
  });

  it("holds a repair-triggered gate after reconciliation until Start coaching", async () => {
    const requireCompletion = vi.fn(() => {
      useEnduragentStore.setState((state) => ({
        onboarding: { ...state.onboarding, completionRequired: true },
      }));
    });
    useEnduragentStore.getState().bindOnboardingActions({
      requireCompletion,
      openRouter: { dismiss: () => undefined },
    } as unknown as OnboardingController);
    await renderWithLanguage(<Shell onReady={() => {}} />);

    act(() => {
      useEnduragentStore.getState().patchSettings({
        credentials: REPAIR_REQUIRED_CREDENTIALS,
      });
    });

    expect(requireCompletion).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(document.querySelector('[data-shell="gate"]')).not.toBeNull();
    });

    act(() => {
      useEnduragentStore.getState().patchSettings({ credentials: { status: "closed" } });
    });

    await waitFor(() => {
      expect(document.querySelector('[data-shell="gate"]')).not.toBeNull();
      expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    });
  });

  it("reports onboarding startup as pending until the decision settles", async () => {
    useEnduragentStore.setState({ onboardingStartupSettled: false });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(document.querySelector('[data-onboarding="pending"]')).not.toBeNull();

    act(() => {
      useEnduragentStore.getState().setOnboardingStartupSettled(true);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-onboarding="settled"]')).not.toBeNull();
    });
  });

  it("disables the new chat button until the chat controller is bound", async () => {
    useEnduragentStore.setState({ chatActions: null });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
  });

  it("routes the new chat button at the controller's new-conversation flow", async () => {
    const user = userEvent.setup();
    const actions = stubActions();
    useEnduragentStore.setState({ chatActions: actions, activeView: "settings" });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    await user.click(screen.getByRole("button", { name: "New chat" }));

    expect(actions.openNewConversation).toHaveBeenCalledTimes(1);
    expect(useEnduragentStore.getState().activeView).toBe("chat");
  });

  it("keeps the new chat button focusable while a reset outcome is uncertain", async () => {
    const user = userEvent.setup();
    const actions = stubActions();
    useEnduragentStore.setState({
      chatActions: actions,
      chat: {
        ...EMPTY_CHAT_SURFACE,
        newConversationUnavailable: true,
        resetPhase: "uncertain",
      },
    });
    await renderWithLanguage(<Shell onReady={() => {}} />);

    const opener = screen.getByRole("button", { name: "New chat" });
    expect(opener).toBeEnabled();
    expect(opener).toHaveAttribute("aria-disabled", "true");

    await user.click(opener);
    expect(actions.openNewConversation).not.toHaveBeenCalled();
  });
});

it("reads the startup status from the selected language catalog", async () => {
  const previous = useEnduragentStore.getState();
  useEnduragentStore.setState({
    settings: { ...previous.settings, language: { status: "ready", value: "it" } },
    onboarding: { ...CLOSED_ONBOARDING, initialized: false },
  });
  await renderWithCatalog(<Shell onReady={() => {}} />, {
    shell: { checkingSetup: "Verifica della configurazione…" },
  });
  expect(screen.getByRole("status")).toHaveTextContent("Verifica della configurazione…");
  expect(screen.getByRole("status")).toHaveAttribute("lang", "it");
  useEnduragentStore.setState(previous);
});
