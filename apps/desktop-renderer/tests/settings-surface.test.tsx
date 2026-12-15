import { LANGUAGE_OPTIONS } from "@enduragent/i18n";
import type { CoachClient } from "@enduragent/coach-client";
import type {
  LanguageTag,
  RuntimeConfigSnapshot,
  SpendCapMode,
  SpendSummary,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithLanguage as render, renderWithCatalog } from "./language-harness";
import { App } from "../src/app/App";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { describeLanguage } from "@enduragent/i18n";
import { Shell } from "../src/app/Shell";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import {
  createIntervalsSignInHealth,
  type IntervalsSignInHealth,
} from "../src/intervals-sign-in-health";
import type {
  CredentialDeleteResult,
  CredentialRecoveryStatus,
  CredentialResetResult,
  IntervalsCredentialMutationResult,
  OnboardingLlmConfiguration,
  OnboardingLlmSelection,
  OnboardingLlmSelectionResult,
} from "../src/onboarding/bridge";
import type {
  ChatGptStatus,
  ClaudeCliStatus,
  CredentialSlotStatus,
} from "../src/onboarding/machine";
import { createOnboardingState } from "../src/onboarding/machine";
import {
  createOnboardingController,
  onboardingCredentialMutationActive,
  type OnboardingController,
} from "../src/onboarding/controller";
import { createAthleteSettingsController } from "../src/settings/athlete-controller";
import {
  credentialChangesBlocked,
  createCredentialSettingsController,
} from "../src/settings/credential-controller";
import type { LanguagePreferenceViewState } from "../src/settings/language-controller";
import { createSettingsPanes } from "../src/settings/panes";
import { createProviderModelSettingsController } from "../src/settings/provider-model-controller";
import { createSessionSettingsController } from "../src/settings/session-controller";
import {
  createTelegramSettingsController,
  type TelegramControlStatus,
} from "../src/settings/telegram-controller";
import { createSpendMeterController } from "../src/spend-meter/controller";
import { createOnboardingViewAdapter } from "../src/state/adapters/onboarding";
import {
  createAthleteSettingsAdapter,
  createCoachSettingsAdapter,
  createConversationSettingsAdapter,
  createCredentialSettingsAdapter,
} from "../src/state/adapters/settings";
import { createSpendSettingsAdapter } from "../src/state/adapters/spend";
import { createTelegramSettingsAdapter } from "../src/state/adapters/telegram";
import { createUpdateSettingsAdapter } from "../src/state/adapters/update";
import { credentialDrafts } from "../src/state/credential-drafts";
import { CLOSED_PANE, EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { CLOSED_ONBOARDING, READY_ONBOARDING, setupReady } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { IDLE_MANUAL_SYNC } from "../src/state/sync-slice";
import type { TrainingSyncDroppedActivities } from "../src/training-sync";
import { toManualSyncViewState } from "../src/training-context/manual-sync";
import type { DesktopUpdateState } from "../src/update/controller";
import { createDesktopUpdateController } from "../src/update/controller";
import { SettingsView } from "../src/ui/settings/SettingsView";
import { SyncChip } from "../src/ui/sidebar/SyncChip";
import {
  clearTrainingRestrictionFocusRequest,
  requestTrainingRestrictionFocus,
} from "../src/ui/settings/restriction-focus";
import { OPEN_CHAT } from "./coach-chat-harness";
import { testBridge } from "./onboarding-harness";

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function snapshot(overrides: Partial<RuntimeConfigSnapshot> = {}): RuntimeConfigSnapshot {
  return {
    schemaVersion: 3,
    llm: { provider: "anthropic", model: "synthetic-model", credential_configured: true },
    intervals: {
      athlete_id: "i1",
      credential_configured: true,
      managedByEnvironment: { athleteId: false },
    },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
      managedByEnvironment: {
        historyTokenBudgetRatio: false,
        idleMinutes: false,
        dailyResetHour: false,
        resetArchiveRetentionDays: false,
        timezone: false,
      },
    },
    ...overrides,
  };
}

function llmConfiguration(): OnboardingLlmConfiguration {
  return {
    schemaVersion: 1,
    catalogRevision: 7,
    providers: [
      {
        provider: "anthropic",
        defaultModel: "synthetic-model",
        models: [
          { value: "synthetic-model", label: "Synthetic" },
          { value: "synthetic-fast", label: "Synthetic fast", hint: "cheap" },
        ],
      },
      {
        provider: "openrouter",
        defaultModel: "vendor/synthetic",
        models: [{ value: "vendor/synthetic", label: "Vendor synthetic" }],
      },
    ],
    active: { provider: "anthropic", model: "synthetic-model", kind: "listed" },
  };
}

const CHATGPT_PROVIDER = {
  provider: "openai-codex",
  defaultModel: "gpt-5.5",
  models: [{ value: "gpt-5.5", label: "GPT-5.5" }],
} as const;

const CLAUDE_PROVIDER = {
  provider: "claude-cli",
  defaultModel: "sonnet",
  models: [{ value: "sonnet", label: "Claude Sonnet" }],
} as const;

function catalogueWith(
  extra: readonly (typeof CHATGPT_PROVIDER | typeof CLAUDE_PROVIDER)[],
  active: OnboardingLlmConfiguration["active"],
): OnboardingLlmConfiguration {
  const base = llmConfiguration();
  return {
    ...base,
    providers: [...base.providers, ...extra],
    active,
  };
}

function seedOnboardingPrimaryAi(input: {
  readonly draftProvider: string;
  readonly active: OnboardingLlmConfiguration["active"];
  readonly chatGpt?: ChatGptStatus;
  readonly extraProviders?: readonly (typeof CHATGPT_PROVIDER | typeof CLAUDE_PROVIDER)[];
}): void {
  const configuration = catalogueWith(input.extraProviders ?? [CHATGPT_PROVIDER], input.active);
  const draftProvider =
    configuration.providers.find((entry) => entry.provider === input.draftProvider) ??
    configuration.providers[0]!;
  const chatGpt = input.chatGpt ?? { state: "absent", runtimeReady: false };
  useEnduragentStore.setState((state) => ({
    onboarding: {
      ...state.onboarding,
      wizard: createOnboardingState(state.onboarding.statuses, chatGpt),
      configuration,
      draft: {
        catalogRevision: configuration.catalogRevision,
        provider: draftProvider,
        modelChoice: draftProvider.defaultModel,
        customModel: "",
        endpointMode: "automatic",
        customEndpoint: "",
      },
    },
  }));
}

function spendSummary(overrides: Partial<SpendSummary> = {}): SpendSummary {
  return {
    localDate: "1998-07-06",
    timezone: "UTC",
    dailyCapUsd: 0.5,
    knownSpendUsd: 0.6,
    generationCount: 2,
    pricedGenerationCount: 1,
    unpricedGenerationCount: 1,
    malformedLineCount: 0,
    spendComplete: false,
    capStatus: "reached",
    capMode: "warn",
    cacheReadTokens: 400,
    knownCacheReadSavingsUsd: 0,
    cacheSavingsComplete: false,
    routes: [
      {
        provider: "openrouter",
        model: "example/synthetic",
        generationCount: 2,
        pricedGenerationCount: 1,
        unpricedGenerationCount: 1,
        providerReportedGenerationCount: 1,
        knownSpendUsd: 0.6,
        cacheReadTokens: 400,
        cacheReadSavingsUsd: null,
        caching: "unavailable",
        disclosure: "caching unavailable on this route",
      },
    ],
    ...overrides,
  } as SpendSummary;
}

function stravaDroppedActivities(): TrainingSyncDroppedActivities {
  return {
    overall: {
      total: 67,
      visible: 5,
      restrictions: [{ reason: "source-restricted", source: "STRAVA", count: 60 }],
      other: 2,
    },
    recent7Days: {
      total: 5,
      visible: 1,
      restrictions: [{ reason: "source-restricted", source: "STRAVA", count: 4 }],
      other: 0,
    },
  };
}

function telegramStatus(overrides: Partial<TelegramControlStatus> = {}): TelegramControlStatus {
  return {
    channel: { desiredState: "disabled", state: "disabled" },
    bot: { state: "unconfigured" },
    pairing: { state: "unpaired" },
    credentialConfigured: false,
    gapWarning: { state: "clear" },
    ...overrides,
  };
}

interface HarnessOptions {
  readonly runtime?: () => RuntimeConfigSnapshot;
  readonly configureRuntime?: (params: unknown) => Promise<unknown>;
  readonly applyLlmSelection?: (
    selection: OnboardingLlmSelection,
  ) => Promise<OnboardingLlmSelectionResult>;
  readonly llm?: () => OnboardingLlmConfiguration;
  readonly credentialStatuses?: readonly CredentialSlotStatus[];
  readonly loadCredentialStatuses?: () => Promise<readonly CredentialSlotStatus[]>;
  readonly chatGptStatus?: ChatGptStatus;
  readonly claudeCliStatus?: () => Promise<ClaudeCliStatus>;
  readonly deleteCredential?: () => Promise<CredentialDeleteResult>;
  readonly credentialRecoveryStatus?: () => Promise<CredentialRecoveryStatus>;
  readonly retryCredentialRecovery?: () => Promise<CredentialRecoveryStatus>;
  readonly resetAllCredentials?: () => Promise<CredentialResetResult>;
  readonly onDeleted?: () => Promise<void> | void;
  readonly onReconciled?: () => Promise<void> | void;
  readonly updateState?: DesktopUpdateState;
  readonly spend?: () => Promise<SpendSummary>;
  readonly setSpendCap?: (value: number) => Promise<SpendSummary>;
  readonly telegram?: TelegramControlStatus;
  readonly codexAgentSupported?: boolean;
  readonly wrapClients?: (clients: DesktopCoachClientProvider) => DesktopCoachClientProvider;
}

function createHarness(options: HarnessOptions = {}) {
  const store = useEnduragentStore;
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  let defaultRuntime = snapshot();
  const runtime = options.runtime ?? (() => defaultRuntime);
  const client = {
    call: vi.fn(async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "getRuntimeConfig") return runtime();
      if (method === "configureRuntime") {
        const result =
          options.configureRuntime === undefined
            ? {
                schemaVersion: 3 as const,
                status: "applied" as const,
                applied: { llm: true, intervals: true, session: true },
              }
            : await options.configureRuntime(params);
        const patch = params as { readonly session?: { readonly timezone?: string } };
        if (
          options.runtime === undefined &&
          typeof result === "object" &&
          result !== null &&
          "status" in result &&
          result.status === "applied" &&
          patch.session?.timezone !== undefined
        ) {
          defaultRuntime = snapshot({
            ...defaultRuntime,
            session: { ...defaultRuntime.session, timezone: patch.session.timezone },
          });
        }
        return result;
      }
      if (method === "getSpendSummary") {
        return options.spend === undefined ? spendSummary() : await options.spend();
      }
      if (method === "setDailySpendCap") {
        const { dailyCapUsd: cap, mode } = params as {
          readonly dailyCapUsd: number;
          readonly mode?: SpendCapMode;
        };
        return options.setSpendCap === undefined
          ? spendSummary({
              dailyCapUsd: cap,
              capStatus: "unknown",
              ...(mode === undefined ? {} : { capMode: mode }),
            })
          : await options.setSpendCap(cap);
      }
      throw new TypeError(`unexpected rpc ${method}`);
    }),
  } as unknown as CoachClient;
  const directClients: DesktopCoachClientProvider = {
    getClient: async () => client,
    reconnect: async () => client,
    onConnectionOpen: () => () => {},
    close: async () => {},
  };
  const clients = options.wrapClients?.(directClients) ?? directClients;

  const restartToUpdate = vi.fn(async (): Promise<DesktopUpdateState> => ({
    status: "installing",
    version: "9.9.9",
  }));
  const checkForUpdates = vi.fn(async (): Promise<DesktopUpdateState> => ({ status: "current" }));
  const applyLlmSelection = vi.fn(
    options.applyLlmSelection ??
      (async (): Promise<OnboardingLlmSelectionResult> => ({
        status: "configured",
        runtimeReady: true,
      })),
  );
  const deleteCredential = vi.fn(
    options.deleteCredential ??
      (async (): Promise<CredentialDeleteResult> => ({
        credential: "openrouter",
        status: "deleted",
        cleanupPending: false,
      })),
  );
  const resetAllCredentials = vi.fn(
    options.resetAllCredentials ??
      (async (): Promise<CredentialResetResult> => ({
        status: "reset",
        keyCleanupPending: false,
      })),
  );
  const retryCredentialRecovery = vi.fn(
    options.retryCredentialRecovery ??
      (async (): Promise<CredentialRecoveryStatus> => ({
        state: "ready",
        unverifiedEnvelopes: 0,
      })),
  );
  const openSetup = vi.fn();
  const onDeleted = vi.fn(options.onDeleted ?? (async () => {}));
  const onReconciled = vi.fn(options.onReconciled ?? (async () => {}));

  const coachAdapter = createCoachSettingsAdapter({
    publish: (state) => store.getState().patchSettings({ coach: state }),
  });
  const credentialAdapter = createCredentialSettingsAdapter({
    publish: (state) => store.getState().patchSettings({ credentials: state }),
  });
  const athleteAdapter = createAthleteSettingsAdapter({
    publish: (state) => store.getState().patchSettings({ athlete: state }),
  });
  const conversationAdapter = createConversationSettingsAdapter({
    publish: (state) => store.getState().patchSettings({ conversation: state }),
  });
  const telegramAdapter = createTelegramSettingsAdapter({
    publish: (state) => store.getState().patchSettings({ telegram: state }),
  });
  const spendAdapter = createSpendSettingsAdapter({
    publish: (next) => store.getState().patchSettings({ spend: next }),
  });
  const updateAdapter = createUpdateSettingsAdapter({
    publish: (next) => store.getState().patchSettings({ update: next }),
  });

  const conversationController = createSessionSettingsController({
    clients,
    beginMutation: () => store.getState().beginSettingsMutation("session"),
    view: conversationAdapter.view,
  });
  const credentialController = createCredentialSettingsController({
    clients,
    loadStatuses:
      options.loadCredentialStatuses ??
      (async () =>
        options.credentialStatuses ?? [
          { slot: "anthropic", state: "configured", runtimeState: "active" },
          { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
        ]),
    loadChatGptStatus: async () =>
      options.chatGptStatus ?? { state: "absent", runtimeReady: false },
    loadRecoveryStatus:
      options.credentialRecoveryStatus ??
      (async (): Promise<CredentialRecoveryStatus> => ({
        state: "ready",
        unverifiedEnvelopes: 0,
      })),
    retryCredentialRecovery,
    resetAllCredentials,
    ...(options.claudeCliStatus === undefined
      ? {}
      : { loadClaudeCliStatus: options.claudeCliStatus }),
    deleteCredential,
    openSetup,
    onDeleted,
    onReconciled,
    credentialMutationsBlocked: () =>
      onboardingCredentialMutationActive(store.getState().onboarding),
    beginMutation: () => store.getState().beginSettingsMutation("credential"),
    view: credentialAdapter.view,
  });
  const athleteController = createAthleteSettingsController({
    clients,
    openSetup,
    beginMutation: () => store.getState().beginSettingsMutation("athlete"),
    view: athleteAdapter.view,
  });
  const coachController = createProviderModelSettingsController({
    load: async () => (options.llm ?? llmConfiguration)(),
    apply: applyLlmSelection,
    openSetup,
    beginMutation: () => store.getState().beginSettingsMutation("provider-model"),
    ...(options.codexAgentSupported === undefined
      ? {}
      : { codexAgentSupported: options.codexAgentSupported }),
    view: coachAdapter.view,
  });
  const appliedTelegram = (current: TelegramControlStatus) =>
    ({ outcome: "applied", current }) as const;
  const loadTelegramStatus = vi.fn(async () => options.telegram ?? telegramStatus());
  const pasteTelegramToken = vi.fn(async () =>
    appliedTelegram(
      telegramStatus({
        bot: { state: "ready", username: "synthetic_bot" },
        credentialConfigured: true,
      }),
    ),
  );
  const scheduleTelegramPoll = vi.fn(() => 1);
  const cancelTelegramPoll = vi.fn();
  const telegramController = createTelegramSettingsController({
    bridge: {
      status: loadTelegramStatus,
      pasteTokenFromClipboard: pasteTelegramToken,
      enable: async () =>
        appliedTelegram(
          telegramStatus({
            channel: { desiredState: "enabled", state: "starting" },
            bot: { state: "ready", username: "synthetic_bot" },
            pairing: { state: "paired" },
            credentialConfigured: true,
          }),
        ),
      disable: async () => appliedTelegram(telegramStatus()),
      remove: async () => appliedTelegram(telegramStatus()),
      reconcile: async () => appliedTelegram(telegramStatus()),
      removeWebhook: async () => appliedTelegram(telegramStatus()),
      beginPairing: async () => appliedTelegram(telegramStatus()),
      cancelPairing: async () => appliedTelegram(telegramStatus()),
      acknowledgeGapWarning: async () => appliedTelegram(telegramStatus()),
      listAllowedSenders: async () => ({ senders: [] }),
      addAllowedSender: async () => ({ outcome: "applied", current: { senders: [] } }),
      removeAllowedSender: async () => ({ outcome: "applied", current: { senders: [] } }),
    },
    beginMutation: () => store.getState().beginSettingsMutation("telegram"),
    view: telegramAdapter.view,
    setInterval: scheduleTelegramPoll as unknown as typeof globalThis.setInterval,
    clearInterval: cancelTelegramPoll as unknown as typeof globalThis.clearInterval,
  });
  const spendController = createSpendMeterController({
    clients,
    view: spendAdapter.view,
    setInterval: (() => 0) as unknown as typeof globalThis.setInterval,
    clearInterval: (() => {}) as unknown as typeof globalThis.clearInterval,
  });
  let updateListener: ((state: DesktopUpdateState) => void) | undefined;
  const updateController = createDesktopUpdateController({
    bridge: {
      getUpdateState: async () => options.updateState ?? { status: "idle" },
      checkForUpdates,
      restartToUpdate,
      onUpdateState: (listener) => {
        updateListener = listener;
        return () => {
          updateListener = undefined;
        };
      },
    },
    view: updateAdapter.view,
  });
  const panes = createSettingsPanes({
    coach: coachController,
    credentials: credentialController,
    others: [athleteController, conversationController],
  });
  store.getState().bindSettingsPorts({
    panes,
    coach: coachAdapter.port,
    credentials: credentialAdapter.port,
    athlete: athleteAdapter.port,
    conversation: conversationAdapter.port,
    telegram: telegramAdapter.port,
    spend: spendAdapter.port,
    update: updateAdapter.port,
    units: { set: vi.fn() },
    language: { set: vi.fn() },
    openSetup,
  });
  void telegramController.activate();

  return {
    calls,
    applyLlmSelection,
    deleteCredential,
    resetAllCredentials,
    retryCredentialRecovery,
    restartToUpdate,
    checkForUpdates,
    openSetup,
    onDeleted,
    onReconciled,
    pasteTelegramToken,
    loadTelegramStatus,
    scheduleTelegramPoll,
    cancelTelegramPoll,
    credentialController,
    telegramController,
    spendController,
    panes,
    startUpdate: () => updateController.start(),
    publishUpdate: (state: DesktopUpdateState) => updateListener?.(state),
    dispose() {
      coachController.dispose();
      credentialController.dispose();
      athleteController.dispose();
      conversationController.dispose();
      telegramController.dispose();
      spendController.dispose();
      updateController.dispose();
      store.getState().bindSettingsPorts(null);
    },
  };
}

let harness: ReturnType<typeof createHarness> | undefined;

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-GB");
  const configuration = llmConfiguration();
  const provider = configuration.providers[0]!;
  const statuses = [
    { slot: "anthropic", state: "configured", runtimeState: "active" },
    { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
    { slot: "intervals-icu", state: "configured", runtimeState: "active" },
  ] as const;
  useEnduragentStore.setState({
    activeView: "settings",
    coachChat: OPEN_CHAT,
    settings: EMPTY_SETTINGS_SURFACE,
    settingsPorts: null,
    sync: IDLE_MANUAL_SYNC,
    onboarding: {
      ...READY_ONBOARDING,
      wizard: createOnboardingState(statuses),
      statuses,
      configuration,
      draft: {
        catalogRevision: configuration.catalogRevision,
        provider,
        modelChoice: provider.defaultModel,
        customModel: "",
        endpointMode: "automatic",
        customEndpoint: "",
      },
    },
    onboardingActions: {
      selectProvider(selected: string) {
        useEnduragentStore.setState((state) => {
          const selectedProvider = state.onboarding.configuration?.providers.find(
            (entry) => entry.provider === selected,
          );
          if (selectedProvider === undefined) return state;
          return {
            onboarding: {
              ...state.onboarding,
              draft: {
                catalogRevision: state.onboarding.configuration?.catalogRevision ?? 7,
                provider: selectedProvider,
                modelChoice: selectedProvider.defaultModel,
                customModel: "",
                endpointMode: "automatic",
                customEndpoint: "",
              },
            },
          };
        });
      },
      selectModel() {},
      setCustomModel() {},
      setEndpointMode() {},
      setCustomEndpoint() {},
      openRouter: { checkCredits() {}, dismiss() {} },
    } as unknown as OnboardingController,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  harness?.dispose();
  harness = undefined;
  useEnduragentStore.setState({
    activeView: "chat",
    settings: EMPTY_SETTINGS_SURFACE,
    settingsPorts: null,
    sync: IDLE_MANUAL_SYNC,
    intervalsSignInRejected: false,
  });
  clearTrainingRestrictionFocusRequest();
});

async function renderSettings(options: HarnessOptions = {}) {
  harness = createHarness(options);
  await render(<SettingsView />);
  await waitFor(() => {
    expect(useEnduragentStore.getState().settings.coach.status).toBe("ready");
    expect(useEnduragentStore.getState().settings.conversation.status).toBe("ready");
    expect(useEnduragentStore.getState().settings.credentials.status).toBe("ready");
  });
  return harness;
}

describe("training restriction repair", () => {
  it("shows the repair card only while Strava restrictions exist", async () => {
    useEnduragentStore.setState({
      sync: toManualSyncViewState({
        status: "succeeded",
        operation: 1,
        kind: "published",
        droppedActivities: stravaDroppedActivities(),
      }),
    });
    await render(<SettingsView />);

    const settings = screen.getByRole("region", { name: "Settings" });
    const notice = settings.querySelector("#strava-restricted-activities");
    expect(notice).not.toBeNull();
    expect(notice).toHaveTextContent("60 of 67 activities are hidden by Strava");
    expect(notice).toHaveTextContent("third-party AI tools");
    expect(notice).toHaveTextContent("recording source directly to intervals.icu");
    expect(notice).toHaveTextContent("Import All Strava Data");
    expect(notice).toHaveTextContent("intervals.icu supporter subscription");
    const help = screen.getByRole("link", { name: "How to get those rides" });
    expect(help).toHaveAttribute("href", "https://enduragent.icu/help/strava");
    expect(help).toHaveAttribute("target", "_blank");

    act(() => {
      useEnduragentStore.setState({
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
    });

    await waitFor(() => {
      expect(settings.querySelector("#strava-restricted-activities")).toBeNull();
    });
  });

  it("focuses the Settings heading when a pending request has no repair card", async () => {
    requestTrainingRestrictionFocus();
    await render(<SettingsView />);

    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
  });

  it("leaves focus alone on an ordinary Settings mount", async () => {
    await render(<SettingsView />);

    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(heading).not.toHaveFocus();
  });
});

describe("settings setup inventory", () => {
  it("reloads a stale credential inventory before confirming an Intervals deletion", async () => {
    const user = userEvent.setup();
    let intervalsConnected = false;
    const loadCredentialStatuses = vi.fn(async (): Promise<readonly CredentialSlotStatus[]> => [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
      ...(intervalsConnected
        ? ([{ slot: "intervals-icu", state: "configured", runtimeState: "active" }] as const)
        : []),
    ]);
    const bridge = testBridge(async () => ({ status: "configured", runtimeReady: true }));
    bridge.credentialStatuses.mockImplementation(loadCredentialStatuses);
    bridge.signInWithIntervals.mockImplementation(async () => {
      intervalsConnected = true;
      return {
        outcome: "applied",
        current: { slot: "intervals-icu", state: "configured", runtimeState: "active" },
      };
    });
    const onboardingView = createOnboardingViewAdapter({
      publish: (next) => useEnduragentStore.getState().setOnboarding(next),
    });
    const onboarding = createOnboardingController({
      bridge,
      credentials: credentialDrafts,
      view: onboardingView.view,
      focusOpener: vi.fn(),
    });
    useEnduragentStore.getState().bindOnboardingActions(onboarding);

    try {
      await act(async () => onboarding.open());
      await renderSettings({
        runtime: () =>
          snapshot({
            intervals: {
              athlete_id: "i1",
              credential_configured: intervalsConnected,
              managedByEnvironment: { athleteId: false },
            },
          }),
        loadCredentialStatuses,
      });

      expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
        status: "ready",
        entries: expect.not.arrayContaining([
          expect.objectContaining({ credential: "intervals-icu" }),
        ]),
      });
      expect(loadCredentialStatuses).toHaveBeenCalledTimes(2);

      await user.click(screen.getByRole("button", { name: "Connect Intervals.icu" }));
      await user.click(screen.getByRole("button", { name: "Sign in with Intervals.icu" }));
      const remove = await screen.findByRole("button", {
        name: "Disconnect Intervals.icu",
      });
      await waitFor(() => expect(remove).toHaveFocus());
      expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
        status: "ready",
        entries: expect.not.arrayContaining([
          expect.objectContaining({ credential: "intervals-icu" }),
        ]),
      });
      expect(loadCredentialStatuses).toHaveBeenCalledTimes(2);

      await user.click(remove);

      expect(await screen.findByText("Disconnect Intervals.icu?")).toBeInTheDocument();
      const cancel = screen.getByRole("button", { name: "Cancel" });
      await waitFor(() => expect(cancel).toHaveFocus());
      expect(loadCredentialStatuses).toHaveBeenCalledTimes(3);
    } finally {
      onboarding.dispose();
      onboardingView.dispose();
      useEnduragentStore.getState().bindOnboardingActions(null);
    }
  });

  it("renders setup first without standalone Credentials or Application setup actions", async () => {
    await renderSettings();
    const settings = screen.getByRole("region", { name: "Settings" });
    const setup = settings.querySelector('[data-setup-host="settings"]');
    expect(setup).not.toBeNull();
    expect(within(setup as HTMLElement).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Setup",
    );
    expect(setup?.nextElementSibling?.textContent).toBe("Channels");
    const aiRow = setup?.querySelector<HTMLElement>('[data-setup-row="ai"]');
    const trainingRow = setup?.querySelector<HTMLElement>('[data-setup-row="training"]');
    expect(aiRow).not.toBeNull();
    expect(trainingRow).not.toBeNull();
    expect(
      within(aiRow as HTMLElement).getByRole("button", { name: "Change what powers your coach" })
        .className,
    ).toContain("border-transparent");
    expect(
      within(trainingRow as HTMLElement).getByRole("button", {
        name: "Disconnect Intervals.icu",
      }).className,
    ).toContain("text-destructive");
    expect(
      within(aiRow as HTMLElement).getByRole("button", {
        name: "Delete the Anthropic credential",
      }).className,
    ).toMatch(/destructive/u);
    expect(
      within(trainingRow as HTMLElement).queryByRole("button", {
        name: "Change Intervals.icu",
      }),
    ).toBeNull();
    expect(setup?.querySelector('[data-setup-row="saved-anthropic"]')).toBeNull();
    expect(setup?.querySelector('[data-setup-row="saved-openrouter"]')).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Credentials" })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Application" })).queryByRole("button", {
        name: "Open setup",
      }),
    ).toBeNull();
  });

  it("shows Active ChatGPT in the first Setup row when draft still points at another provider", async () => {
    seedOnboardingPrimaryAi({
      draftProvider: "anthropic",
      active: { provider: "openai-codex", model: "gpt-5.5", kind: "listed" },
      chatGpt: { state: "configured", runtimeReady: true },
    });
    await renderSettings({
      runtime: () =>
        snapshot({
          llm: { provider: "openai-codex", model: "gpt-5.5", credential_configured: true },
        }),
      chatGptStatus: { state: "configured", runtimeReady: true },
      credentialStatuses: [
        { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
        { slot: "intervals-icu", state: "configured", runtimeState: "active" },
      ],
      llm: () =>
        catalogueWith([CHATGPT_PROVIDER], {
          provider: "openai-codex",
          model: "gpt-5.5",
          kind: "listed",
        }),
    });

    const setup = document.querySelector('[data-setup-host="settings"]');
    const aiRow = setup?.querySelector<HTMLElement>('[data-setup-row="ai"]');
    expect(aiRow).not.toBeNull();
    expect(aiRow).toHaveAttribute("data-state", "ready");
    expect(aiRow?.querySelector("[data-setup-row-title]")?.textContent).toContain(
      "ChatGPT subscription",
    );
    expect(aiRow?.querySelector("[data-setup-row-subtitle]")?.textContent).toBe(
      "Connected · powers your coach",
    );
    expect(
      within(aiRow as HTMLElement).getByRole("button", { name: "Change what powers your coach" }),
    ).toBeEnabled();
    expect(
      within(aiRow as HTMLElement).getByRole("button", { name: "Delete the ChatGPT credential" }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Choose what powers your coach" })).toBeNull();
    expect(setup?.querySelector('[data-setup-row="saved-openai-codex"]')).toBeNull();
    expect(screen.queryByText(/ChatGPT profile/u)).toBeNull();
    expect(setup?.querySelector('[data-setup-row="saved-openrouter"]')).not.toBeNull();
  });

  it("hides Active ChatGPT extra rows when runtime is ready even if onboarding active is unset", async () => {
    seedOnboardingPrimaryAi({
      draftProvider: "anthropic",
      active: null,
      chatGpt: { state: "configured", runtimeReady: true },
    });
    await renderSettings({
      runtime: () =>
        snapshot({
          llm: { provider: "openai-codex", model: "gpt-5.5", credential_configured: true },
        }),
      chatGptStatus: { state: "configured", runtimeReady: true },
      credentialStatuses: [{ slot: "intervals-icu", state: "configured", runtimeState: "active" }],
    });

    const aiRow = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
    expect(aiRow?.querySelector("[data-setup-row-title]")?.textContent).toContain(
      "ChatGPT subscription",
    );
    expect(
      within(aiRow as HTMLElement).getByRole("button", { name: "Change what powers your coach" }),
    ).toBeEnabled();
    expect(document.querySelector('[data-setup-row="saved-openai-codex"]')).toBeNull();
  });

  it("keeps a stored ChatGPT profile under additional credentials when another key is primary", async () => {
    await renderSettings({
      chatGptStatus: { state: "configured", runtimeReady: false },
    });

    const extra = document.querySelector<HTMLElement>('[data-setup-row="saved-openai-codex"]');
    expect(extra).not.toBeNull();
    expect(extra?.textContent).toContain("ChatGPT");
    expect(extra?.textContent).toContain("ChatGPT profile");
    expect(extra?.textContent).toContain("Saved, not active");
    const aiRow = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
    expect(aiRow?.querySelector("[data-setup-row-title]")?.textContent).toContain("API key");
    expect(document.querySelector('[data-setup-row="saved-anthropic"]')).toBeNull();
  });

  it("shows the API-key lane when draft leaves the active key", async () => {
    useEnduragentStore.setState((state) => {
      const openrouter = state.onboarding.configuration?.providers.find(
        (entry) => entry.provider === "openrouter",
      );
      if (openrouter === undefined) return state;
      return {
        onboarding: {
          ...state.onboarding,
          draft: {
            catalogRevision: state.onboarding.configuration?.catalogRevision ?? 7,
            provider: openrouter,
            modelChoice: openrouter.defaultModel,
            customModel: "",
            endpointMode: "automatic",
            customEndpoint: "",
          },
        },
      };
    });
    await renderSettings();

    const aiRow = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
    expect(aiRow?.querySelector("[data-setup-row-title]")?.textContent).toContain("API key");
    expect(
      within(aiRow as HTMLElement).getByRole("button", { name: "Change what powers your coach" }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Choose what powers your coach" })).toBeNull();
    expect(document.querySelector('[data-setup-row="saved-anthropic"]')).toBeNull();
    expect(document.querySelector('[data-setup-row="saved-openrouter"]')).not.toBeNull();
  });

  it("shows Claude Code in the first Setup row when draft still points at an API key", async () => {
    seedOnboardingPrimaryAi({
      draftProvider: "anthropic",
      active: { provider: "claude-cli", model: "sonnet", kind: "listed" },
      extraProviders: [CLAUDE_PROVIDER],
    });
    await renderSettings({
      runtime: () =>
        snapshot({
          llm: { provider: "claude-cli", model: "sonnet", credential_configured: true },
        }),
      credentialStatuses: [{ slot: "intervals-icu", state: "configured", runtimeState: "active" }],
      claudeCliStatus: async () => ({
        state: "ready",
        email: "athlete@example.test",
        plan: "Max",
      }),
    });

    const aiRow = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
    expect(aiRow?.querySelector("[data-setup-row-title]")?.textContent).toContain("Claude Code");
    expect(
      within(aiRow as HTMLElement).getByRole("button", { name: "Change what powers your coach" }),
    ).toBeEnabled();
    expect(document.querySelector('[data-provider="claude-cli"]')).toBeNull();
    expect(screen.queryByText(/athlete@example\.test/u)).toBeNull();
  });

  it("opens the chooser for an inactive saved key without changing active readiness", async () => {
    const user = userEvent.setup();
    await renderSettings();
    const inactive = document.querySelector<HTMLElement>('[data-setup-row="saved-openrouter"]');
    expect(inactive).not.toBeNull();

    expect(
      within(inactive as HTMLElement).getByRole("button", {
        name: "Change the OpenRouter credential",
      }).className,
    ).toContain("border-transparent");

    await user.click(
      within(inactive as HTMLElement).getByRole("button", {
        name: "Change the OpenRouter credential",
      }),
    );

    await waitFor(() =>
      expect(document.querySelector('[data-setup-panel="openrouter"]')).not.toBeNull(),
    );
    expect(screen.getByRole("button", { name: "Sign in with OpenRouter" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Paste a key instead" }));
    await waitFor(() =>
      expect(document.querySelector('[data-setup-panel="api-key"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-setup-menu="ai"]')).toBeNull();
    expect(screen.getByLabelText("Provider")).toHaveTextContent("OpenRouter");
    expect(useEnduragentStore.getState().onboarding.configuration?.active).toEqual({
      provider: "anthropic",
      model: "synthetic-model",
      kind: "listed",
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });
});

describe("Telegram settings surface", () => {
  it("warns that an uncertain primary claim may become visible after restart", async () => {
    await renderSettings({
      telegram: telegramStatus({
        bot: { state: "ready", username: "synthetic_bot" },
        pairing: { state: "failed", errorCode: "telegram-pairing-storage-uncertain" },
        credentialConfigured: true,
      }),
    });

    expect(
      await screen.findByText(
        "The primary Telegram user may have been saved, but Enduragent could not verify storage. Restart Enduragent and check Telegram before pairing again.",
      ),
    ).toBeInTheDocument();
  });
});

describe("settings mutation lock", () => {
  it("disables other panes and blocks leaving Settings while one pane saves", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    const subject = await renderSettings({
      configureRuntime: () => pending.promise,
    });

    const timezone = screen.getByLabelText("Timezone");
    await user.clear(timezone);
    await user.type(timezone, "Asia/Qyzylorda");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.savingOwners).toEqual(["session"]);
    });
    expect(screen.getByRole("region", { name: "Settings" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("button", { name: "Save athlete ID" })).toBeNull();
    expect(screen.getByRole("combobox", { name: /Provider/u })).toBeDisabled();
    expect(
      within(screen.getByRole("region", { name: "Application" })).queryByRole("button", {
        name: "Open setup",
      }),
    ).toBeNull();

    act(() => {
      useEnduragentStore.getState().setActiveView("chat");
    });
    expect(useEnduragentStore.getState().activeView).toBe("settings");

    await act(async () => {
      pending.resolve({
        schemaVersion: 3,
        status: "applied",
        applied: { llm: true, intervals: true, session: true },
      });
      await pending.promise;
    });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.savingOwners).toEqual([]);
    });
    expect(screen.getByRole("region", { name: "Settings" })).not.toHaveAttribute("aria-busy");
    expect(subject.calls.some((call) => call.method === "configureRuntime")).toBe(true);
  });

  it("holds the update action until the active settings mutation settles", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    const subject = await renderSettings({
      configureRuntime: () => pending.promise,
      updateState: { status: "downloaded", version: "1998.7.7" },
    });
    await act(async () => {
      await subject.startUpdate();
    });

    const updateAction = await screen.findByRole("button", {
      name: "Restart to update to version 1998.7.7",
    });
    expect(updateAction).toBeEnabled();

    const timezone = screen.getByLabelText("Timezone");
    await user.clear(timezone);
    await user.type(timezone, "Asia/Qyzylorda");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.savingOwners).toEqual(["session"]);
    });
    expect(updateAction).toBeDisabled();
    await user.click(updateAction);
    expect(subject.restartToUpdate).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve({
        schemaVersion: 3,
        status: "applied",
        applied: { llm: true, intervals: true, session: true },
      });
      await pending.promise;
    });
    await waitFor(() => {
      expect(updateAction).toBeEnabled();
    });

    await user.click(updateAction);
    await waitFor(() => {
      expect(subject.restartToUpdate).toHaveBeenCalledTimes(1);
    });
  });
});

describe("conversation settings", () => {
  it("hides technical controls and saves a valid timezone when focus leaves the field", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();

    const conversation = within(screen.getByRole("region", { name: "Conversation and time" }));
    expect(conversation.getByLabelText("Timezone")).toBeEnabled();
    expect(conversation.queryByLabelText("Daily reset hour")).not.toBeInTheDocument();
    expect(conversation.queryByLabelText("Idle reset (minutes)")).not.toBeInTheDocument();
    expect(conversation.queryByLabelText("Archive retention (days)")).not.toBeInTheDocument();
    expect(conversation.queryByLabelText("History budget (%)")).not.toBeInTheDocument();
    expect(
      conversation.queryByRole("button", { name: "Save conversation settings" }),
    ).not.toBeInTheDocument();
    expect(
      conversation.queryByText(/may make your next message start a fresh conversation/u),
    ).not.toBeInTheDocument();
    expect(
      conversation.queryByText(/changes apply only to future pruning/u),
    ).not.toBeInTheDocument();

    const timezone = conversation.getByLabelText("Timezone");
    await user.clear(timezone);
    await user.type(timezone, "Asia/Qyzylorda");
    expect(subject.calls.filter((call) => call.method === "configureRuntime")).toHaveLength(0);
    await user.tab();

    await waitFor(() => {
      expect(subject.calls.filter((call) => call.method === "configureRuntime")).toHaveLength(1);
    });
    expect(subject.calls.find((call) => call.method === "configureRuntime")?.params).toEqual({
      session: { timezone: "Asia/Qyzylorda" },
    });
  });

  it("saves a valid timezone with Enter and ignores incomplete text", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();

    const timezone = screen.getByLabelText("Timezone");
    expect(timezone).toBeEnabled();
    await user.clear(timezone);
    await user.type(timezone, "Asia/");
    await user.keyboard("{Enter}");
    await user.tab();
    expect(subject.calls.filter((call) => call.method === "configureRuntime")).toHaveLength(0);
    expect(timezone).toHaveAttribute("aria-invalid", "true");
    await user.clear(timezone);
    await user.type(timezone, "Asia/Qyzylorda");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.conversation.status).toBe("saved");
    });
    expect(subject.calls.find((call) => call.method === "configureRuntime")?.params).toEqual({
      session: { timezone: "Asia/Qyzylorda" },
    });
    expect(subject.calls.filter((call) => call.method === "configureRuntime")).toHaveLength(1);
  });

  it("keeps timezone editable and applies the latest committed value during a save", async () => {
    const user = userEvent.setup();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    let attempts = 0;
    const subject = await renderSettings({
      configureRuntime: () => {
        attempts += 1;
        return attempts === 1 ? first.promise : second.promise;
      },
    });
    const conversation = within(screen.getByRole("region", { name: "Conversation and time" }));
    const timezone = conversation.getByLabelText("Timezone");

    await user.clear(timezone);
    await user.type(timezone, "Asia/Qyzylorda");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(subject.calls.filter((call) => call.method === "configureRuntime")).toHaveLength(1);
    });
    expect(timezone).toBeEnabled();
    expect(screen.getByRole("combobox", { name: /Provider/u })).toBeDisabled();

    await user.clear(timezone);
    await user.type(timezone, "Europe/London");
    await user.keyboard("{Enter}");
    first.resolve({
      schemaVersion: 3,
      status: "applied",
      applied: { llm: true, intervals: true, session: true },
    });
    await waitFor(() => {
      expect(subject.calls.filter((call) => call.method === "configureRuntime")).toHaveLength(2);
    });
    expect(useEnduragentStore.getState().settings.conversation.status).toBe("saving");

    second.resolve({
      schemaVersion: 3,
      status: "applied",
      applied: { llm: true, intervals: true, session: true },
    });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.conversation.status).toBe("saved");
    });
    expect(
      subject.calls.filter((call) => call.method === "configureRuntime").map((call) => call.params),
    ).toEqual([
      { session: { timezone: "Asia/Qyzylorda" } },
      { session: { timezone: "Europe/London" } },
    ]);
  });

  it("reloads authority before retrying a failed automatic save", async () => {
    const user = userEvent.setup();
    const configureRuntime = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue({
        schemaVersion: 3,
        status: "applied",
        applied: { llm: true, intervals: true, session: true },
      });
    const subject = await renderSettings({ configureRuntime });
    const initialReads = subject.calls.filter((call) => call.method === "getRuntimeConfig").length;
    const timezone = screen.getByLabelText("Timezone");

    await user.clear(timezone);
    await user.type(timezone, "Asia/Qyzylorda");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByText(
        "Conversation settings couldn’t be saved. Your edits are still here.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reconnect & reload" }));
    await screen.findByText("Conversation settings saved.");

    expect(configureRuntime).toHaveBeenCalledTimes(2);
    expect(configureRuntime).toHaveBeenNthCalledWith(1, {
      session: { timezone: "Asia/Qyzylorda" },
    });
    expect(configureRuntime).toHaveBeenNthCalledWith(2, {
      session: { timezone: "Asia/Qyzylorda" },
    });
    expect(subject.calls.filter((call) => call.method === "getRuntimeConfig")).toHaveLength(
      initialReads + 2,
    );
  });

  it("keeps a managed field read-only", async () => {
    await renderSettings({
      runtime: () =>
        snapshot({
          session: {
            ...snapshot().session,
            managedByEnvironment: {
              ...snapshot().session.managedByEnvironment,
              timezone: true,
            },
          },
        }),
    });

    expect(screen.getByLabelText("Timezone")).toBeDisabled();
    expect(
      screen.getAllByText("Managed by an environment variable. Change it outside Enduragent."),
    ).not.toHaveLength(0);
  });

  it("hides the training account form while preserving pending account verification", async () => {
    await renderSettings({
      runtime: () =>
        snapshot({
          intervals: {
            athlete_id: "i1",
            credential_configured: true,
            credential_verification_pending: true,
            managedByEnvironment: { athleteId: false },
          },
        }),
    });

    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.athlete).toMatchObject({
        status: "ready",
        effective: {
          athlete_id: "i1",
          credential_configured: true,
          credential_verification_pending: true,
        },
      });
    });
    expect(screen.queryByRole("heading", { name: "Training account" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Training account" })).toBeNull();
    expect(screen.queryByLabelText("Athlete ID")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save athlete ID" })).toBeNull();
    expect(screen.queryByText(/Verifying the connected training account/u)).toBeNull();
  });

  it("keeps hidden runtime values in authority without rendering their labels or help", async () => {
    await renderSettings();

    expect(useEnduragentStore.getState().settings.conversation).toMatchObject({
      effective: {
        dailyResetHour: 4,
        idleMinutes: 0,
        resetArchiveRetentionDays: 0,
        historyTokenBudgetRatio: 0.3,
      },
      draft: { timezone: "UTC" },
    });
    expect(screen.queryByText("Daily reset hour")).not.toBeInTheDocument();
    expect(screen.queryByText("Idle reset")).not.toBeInTheDocument();
    expect(screen.queryByText("Archive retention")).not.toBeInTheDocument();
    expect(screen.queryByText("History budget")).not.toBeInTheDocument();
  });
});

describe("settings lifecycle", () => {
  it("keeps setup reachable from Coach and Settings after a successful reset", async () => {
    const user = userEvent.setup();
    const resetContinuation = deferred<void>();
    const refreshedStatuses = deferred<readonly CredentialSlotStatus[]>();
    const configuredStatuses = [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
      { slot: "intervals-icu", state: "configured", runtimeState: "active" },
    ] as const;
    const reconfiguredStatuses = [
      { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
    ] as const;
    let resetCompleted = false;
    let setupCompleted = false;
    const loadCredentialStatuses = vi.fn(() => {
      if (!resetCompleted) return Promise.resolve(configuredStatuses);
      return setupCompleted ? refreshedStatuses.promise : Promise.resolve([]);
    });
    const bridge = testBridge(async () => ({ status: "configured", runtimeReady: true }));
    bridge.credentialStatuses.mockImplementation(loadCredentialStatuses);
    bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    bridge.llmConfiguration.mockImplementation(async () => llmConfiguration());
    bridge.getSetupStatus = vi.fn(async () => ({
      schemaVersion: 1 as const,
      durableTrainingData: true,
    }));
    const onboardingView = createOnboardingViewAdapter({
      publish: (next) => useEnduragentStore.getState().setOnboarding(next),
    });
    const onboarding = createOnboardingController({
      bridge,
      credentials: credentialDrafts,
      view: onboardingView.view,
      focusOpener: vi.fn(),
      credentialMutationsBlocked: () =>
        credentialChangesBlocked(useEnduragentStore.getState().settings.credentials, false),
    });
    useEnduragentStore.getState().bindOnboardingActions(onboarding);

    try {
      await act(async () => onboarding.open());
      expect(setupReady(useEnduragentStore.getState())).toBe(true);
      harness = createHarness({
        runtime: () =>
          snapshot({
            llm: {
              provider: "anthropic",
              model: "synthetic-model",
              credential_configured: !resetCompleted,
            },
            intervals: {
              athlete_id: "i1",
              credential_configured: !resetCompleted,
              managedByEnvironment: { athleteId: false },
            },
          }),
        loadCredentialStatuses,
        credentialRecoveryStatus: async () => ({
          state: "ready",
          unverifiedEnvelopes: resetCompleted ? 0 : 1,
        }),
        resetAllCredentials: async () => {
          resetCompleted = true;
          return { status: "reset", keyCleanupPending: false };
        },
        onDeleted: async () => {
          await onboarding.refresh();
          await resetContinuation.promise;
        },
      });
      await render(<Shell onReady={() => {}} />);
      await screen.findByRole("combobox", { name: /Provider/ });

      await user.click(screen.getByRole("button", { name: "Remove all credentials" }));
      const confirmation = screen.getByRole("group", { name: "Remove all credentials?" });
      await user.click(
        within(confirmation).getByRole("button", { name: "Remove all credentials" }),
      );

      const settingsAiSetup = (): HTMLButtonElement | null =>
        document.querySelector<HTMLButtonElement>(
          '[data-setup-host="settings"] [data-setup-trigger="ai"]',
        );
      await waitFor(() => {
        expect(useEnduragentStore.getState().onboarding.readiness.provider).toBe(false);
        expect(
          credentialChangesBlocked(useEnduragentStore.getState().settings.credentials, false),
        ).toBe(true);
      });
      expect(settingsAiSetup()).toBeDisabled();
      expect(screen.getByRole("button", { name: "Coach" })).toBeDisabled();
      act(() => useEnduragentStore.getState().setActiveView("chat"));
      expect(useEnduragentStore.getState().activeView).toBe("settings");
      expect(screen.getByRole("region", { name: "Settings" })).toBeInTheDocument();

      act(() => resetContinuation.resolve(undefined));

      await waitFor(() => {
        expect(
          credentialChangesBlocked(useEnduragentStore.getState().settings.credentials, false),
        ).toBe(false);
        expect(settingsAiSetup()).toBeEnabled();
        expect(screen.getByRole("button", { name: "Coach" })).toBeEnabled();
      });
      await user.click(screen.getByRole("button", { name: "Coach" }));

      await waitFor(() => {
        expect(document.querySelector('[data-coach-card="setup"]')).not.toBeNull();
        expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
        expect(harness?.credentialController.state()).toEqual({ status: "closed" });
        expect(useEnduragentStore.getState().settings.credentials).toEqual({ status: "closed" });
      });
      const aiSetup = document.querySelector<HTMLButtonElement>(
        '[data-coach-card="setup"] [data-setup-trigger="ai"]',
      );
      expect(aiSetup).toBeEnabled();
      await user.click(aiSetup!);
      await waitFor(() =>
        expect(document.querySelector('[data-setup-panel="ai-picker"]')).not.toBeNull(),
      );

      const loadsBeforeSettingsReopens = loadCredentialStatuses.mock.calls.length;
      setupCompleted = true;
      await user.click(screen.getByRole("button", { name: "Settings" }));

      await waitFor(() => {
        expect(loadCredentialStatuses).toHaveBeenCalledTimes(loadsBeforeSettingsReopens + 1);
        expect(harness?.credentialController.state()).toMatchObject({
          status: "loading",
          announcement: "",
        });
        expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
          status: "loading",
          announcement: "",
        });
      });
      expect(screen.queryByText(/All credentials were removed/u)).not.toBeInTheDocument();

      act(() => refreshedStatuses.resolve(reconfiguredStatuses));
      await waitFor(() => {
        expect(harness?.credentialController.state()).toMatchObject({
          status: "ready",
          entries: [expect.objectContaining({ credential: "openrouter" })],
        });
        expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
          status: "ready",
          entries: [expect.objectContaining({ credential: "openrouter" })],
        });
      });
      expect(screen.queryByText(/All credentials were removed/u)).not.toBeInTheDocument();
    } finally {
      resetContinuation.resolve(undefined);
      refreshedStatuses.resolve(reconfiguredStatuses);
      onboarding.dispose();
      onboardingView.dispose();
      useEnduragentStore.getState().bindOnboardingActions(null);
    }
  });

  it("keeps the resident Telegram controller active when Settings unmounts and remounts", async () => {
    harness = createHarness();
    const view = await render(<SettingsView />);
    await screen.findByRole("combobox", { name: /Provider/ });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.conversation.status).toBe("ready");
      expect(useEnduragentStore.getState().settings.coach.status).toBe("ready");
      expect(useEnduragentStore.getState().settings.athlete.status).toBe("ready");
      expect(useEnduragentStore.getState().settings.credentials.status).toBe("ready");
      expect(useEnduragentStore.getState().settings.telegram.status).toBe("ready");
    });
    const loads = harness.calls.filter((call) => call.method === "getRuntimeConfig").length;
    const telegram = useEnduragentStore.getState().settings.telegram;
    expect(loads).toBeGreaterThan(0);
    expect(harness.loadTelegramStatus).toHaveBeenCalledOnce();
    expect(harness.scheduleTelegramPoll).toHaveBeenCalledOnce();

    view.unmount();

    const settings = useEnduragentStore.getState().settings;
    expect(settings.coach).toEqual(CLOSED_PANE);
    expect(settings.credentials).toEqual(CLOSED_PANE);
    expect(settings.athlete).toEqual(CLOSED_PANE);
    expect(settings.conversation).toEqual(CLOSED_PANE);
    expect(settings.telegram).toBe(telegram);
    expect(harness.telegramController.state()).toBe(telegram);
    expect(harness.cancelTelegramPoll).not.toHaveBeenCalled();

    await render(<SettingsView />);
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.conversation.status).toBe("ready");
    });
    expect(
      harness.calls.filter((call) => call.method === "getRuntimeConfig").length,
    ).toBeGreaterThan(loads);
    expect(useEnduragentStore.getState().settings.telegram).toBe(telegram);
    expect(harness.loadTelegramStatus).toHaveBeenCalledOnce();
    expect(harness.scheduleTelegramPoll).toHaveBeenCalledOnce();
    expect(harness.cancelTelegramPoll).not.toHaveBeenCalled();

    harness.dispose();
    expect(harness.cancelTelegramPoll).toHaveBeenCalledWith(1);
    harness = undefined;
  });
});

describe("settings after a setup change", () => {
  const OPENROUTER_ACTIVE = {
    provider: "openrouter",
    model: "vendor/synthetic",
    kind: "listed",
  } as const;

  function recordPaneStatuses() {
    const coach: string[] = [];
    const credentials: string[] = [];
    const stop = useEnduragentStore.subscribe((state, previous) => {
      if (state.settings.coach !== previous.settings.coach) {
        coach.push(state.settings.coach.status);
      }
      if (state.settings.credentials !== previous.settings.credentials) {
        credentials.push(state.settings.credentials.status);
      }
    });
    return { coach, credentials, stop };
  }

  async function coachActive(active: OnboardingLlmConfiguration["active"]): Promise<void> {
    await waitFor(() => {
      const coach = useEnduragentStore.getState().settings.coach;
      expect(coach.status === "ready" ? coach.active : null).toEqual(active);
    });
  }

  it("reloads the coach route and the credential rows in place once Setup connects a provider", async () => {
    let active: OnboardingLlmConfiguration["active"] = {
      provider: "anthropic",
      model: "synthetic-model",
      kind: "listed",
    };
    let statuses: readonly CredentialSlotStatus[] = [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
    ];
    const loadCredentialStatuses = vi.fn(async () => statuses);
    const subject = await renderSettings({
      llm: () => ({ ...llmConfiguration(), active }),
      loadCredentialStatuses,
    });
    expect(screen.queryByRole("button", { name: "Delete the OpenRouter credential" })).toBeNull();

    active = OPENROUTER_ACTIVE;
    statuses = [
      { slot: "anthropic", state: "configured", runtimeState: "stored-inactive" },
      { slot: "openrouter", state: "configured", runtimeState: "active" },
    ];
    const recorded = recordPaneStatuses();
    act(() => subject.panes.reloadAfterSetup());

    await screen.findByRole("button", { name: "Delete the OpenRouter credential" });
    await coachActive(active);
    recorded.stop();
    expect(recorded.coach).toEqual(["ready"]);
    expect(recorded.credentials).toEqual(["ready"]);
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.getByText("OpenRouter → Vendor synthetic")).toBeInTheDocument();
    expect(coach.getByText("Active")).toHaveAttribute("data-state", "active");
  });

  it("keeps an unsaved custom model and its focus while Setup connects a provider", async () => {
    const user = userEvent.setup();
    let active: OnboardingLlmConfiguration["active"] = {
      provider: "anthropic",
      model: "synthetic-model",
      kind: "listed",
    };
    const subject = await renderSettings({ llm: () => ({ ...llmConfiguration(), active }) });
    await user.click(screen.getByRole("combobox", { name: /^Model$/u }));
    await user.click(await screen.findByRole("option", { name: "Other model…" }));
    const custom = await screen.findByLabelText("Custom model name");
    await waitFor(() => expect(custom).toHaveFocus());
    await user.type(custom, "vendor/experimental");

    active = OPENROUTER_ACTIVE;
    const recorded = recordPaneStatuses();
    act(() => subject.panes.reloadAfterSetup());

    await coachActive(active);
    recorded.stop();
    expect(recorded.coach).not.toContain("loading");
    expect(recorded.coach).not.toContain("closed");
    expect(recorded.credentials).not.toContain("loading");
    expect(screen.getByLabelText("Custom model name")).toHaveValue("vendor/experimental");
    expect(screen.getByLabelText("Custom model name")).toHaveFocus();
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.getByText("Currently active: OpenRouter · vendor/synthetic")).toBeInTheDocument();
    expect(coach.getByText("Unsaved")).toBeInTheDocument();
    expect(subject.applyLlmSelection).not.toHaveBeenCalled();
  });

  it("clears a credential-required save once Setup connects that provider", async () => {
    const user = userEvent.setup();
    let active: OnboardingLlmConfiguration["active"] = {
      provider: "anthropic",
      model: "synthetic-model",
      kind: "listed",
    };
    const subject = await renderSettings({
      llm: () => ({ ...llmConfiguration(), active }),
      applyLlmSelection: async () => ({ status: "refused", reason: "credential-required" }),
    });
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    await user.click(coach.getByRole("combobox", { name: /Provider/u }));
    await user.click(await screen.findByRole("option", { name: "OpenRouter" }));
    await coach.findByRole("button", { name: "Review setup" });

    active = OPENROUTER_ACTIVE;
    act(() => subject.panes.reloadAfterSetup());

    await coachActive(active);
    expect(coach.queryByRole("button", { name: "Review setup" })).toBeNull();
    expect(coach.getByText("OpenRouter → Vendor synthetic")).toBeInTheDocument();
    expect(coach.getByText("Active")).toHaveAttribute("data-state", "active");
  });

  it("keeps the Coach pane after Review setup and reloads it once Setup connects the provider", async () => {
    const user = userEvent.setup();
    let active: OnboardingLlmConfiguration["active"] = {
      provider: "anthropic",
      model: "synthetic-model",
      kind: "listed",
    };
    const subject = await renderSettings({
      llm: () => ({ ...llmConfiguration(), active }),
      applyLlmSelection: async () => ({ status: "refused", reason: "credential-required" }),
    });
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    await user.click(coach.getByRole("combobox", { name: /Provider/u }));
    await user.click(await screen.findByRole("option", { name: "OpenRouter" }));
    await user.click(await coach.findByRole("button", { name: "Review setup" }));
    expect(useEnduragentStore.getState().settings.coach.status).toBe("error");
    expect(coach.getByRole("combobox", { name: /Provider/u })).toBeInTheDocument();

    active = OPENROUTER_ACTIVE;
    act(() => subject.panes.reloadAfterSetup());

    await coachActive(active);
    expect(coach.getByText("OpenRouter → Vendor synthetic")).toBeInTheDocument();
  });

  it("reloads the credential rows that Set up again left once Setup connects a provider", async () => {
    const user = userEvent.setup();
    let statuses: readonly CredentialSlotStatus[] = [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
    ];
    const subject = await renderSettings({
      loadCredentialStatuses: async () => statuses,
      credentialRecoveryStatus: async () => ({ state: "ready", unverifiedEnvelopes: 1 }),
      resetAllCredentials: async () => {
        statuses = [];
        return { status: "reset", keyCleanupPending: false };
      },
    });
    await user.click(screen.getByRole("button", { name: "Remove all credentials" }));
    const confirmation = screen.getByRole("group", { name: "Remove all credentials?" });
    await user.click(within(confirmation).getByRole("button", { name: "Remove all credentials" }));
    await waitFor(() => {
      useEnduragentStore.getState().settingsPorts?.credentials.openSetup();
      expect(subject.credentialController.state().status).toBe("closed");
    });
    expect(subject.openSetup).toHaveBeenCalledOnce();

    statuses = [{ slot: "openrouter", state: "configured", runtimeState: "active" }];
    act(() => subject.panes.reloadAfterSetup());

    await screen.findByRole("button", { name: "Delete the OpenRouter credential" });
  });

  it("does not reload Settings panes after Settings closes", async () => {
    const llm = vi.fn(llmConfiguration);
    const loadCredentialStatuses = vi.fn(async (): Promise<readonly CredentialSlotStatus[]> => []);
    const subject = await renderSettings({ llm, loadCredentialStatuses });
    act(() => useEnduragentStore.getState().closeSettingsPanes());
    const loads = llm.mock.calls.length;
    const credentialLoads = loadCredentialStatuses.mock.calls.length;

    await act(async () => {
      subject.panes.reloadAfterSetup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(llm).toHaveBeenCalledTimes(loads);
    expect(loadCredentialStatuses).toHaveBeenCalledTimes(credentialLoads);
    expect(useEnduragentStore.getState().settings.coach.status).toBe("closed");
  });

  it("leaves closed Settings panes closed when Setup connects a provider", () => {
    const llm = vi.fn(llmConfiguration);
    const loadCredentialStatuses = vi.fn(async (): Promise<readonly CredentialSlotStatus[]> => []);
    harness = createHarness({ llm, loadCredentialStatuses });
    harness.panes.reloadAfterSetup();
    expect(llm).not.toHaveBeenCalled();
    expect(loadCredentialStatuses).not.toHaveBeenCalled();
    expect(useEnduragentStore.getState().settings.coach.status).toBe("closed");
  });

  it("keeps an open delete confirmation when Setup connects a provider", async () => {
    const user = userEvent.setup();
    const loadCredentialStatuses = vi.fn(async (): Promise<readonly CredentialSlotStatus[]> => [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
      { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
    ]);
    const subject = await renderSettings({ loadCredentialStatuses });
    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    act(() => subject.panes.reloadAfterSetup());
    expect(useEnduragentStore.getState().settings.credentials.status).toBe("confirming");
    expect(loadCredentialStatuses).toHaveBeenCalledOnce();
  });
});

describe("credential deletion", () => {
  it("does not offer full reset for verified credentials without repair", async () => {
    await renderSettings();

    expect(screen.queryByRole("button", { name: "Remove all credentials" })).toBeNull();
  });

  it("offers inline removal when saved credentials are unverified", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      credentialRecoveryStatus: async () => ({ state: "ready", unverifiedEnvelopes: 1 }),
    });

    await user.click(screen.getByRole("button", { name: "Remove all credentials" }));

    const confirmation = screen.getByRole("group", { name: "Remove all credentials?" });
    await waitFor(() =>
      expect(within(confirmation).getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    expect(subject.resetAllCredentials).not.toHaveBeenCalled();

    await user.click(within(confirmation).getByRole("button", { name: "Remove all credentials" }));
    await waitFor(() => expect(subject.resetAllCredentials).toHaveBeenCalledOnce());
  });

  it("offers Retry when a missing Keychain item may have been restored", async () => {
    const user = userEvent.setup();
    let recovery: CredentialRecoveryStatus = { state: "missing" };
    const subject = await renderSettings({
      credentialRecoveryStatus: async () => recovery,
      retryCredentialRecovery: async () => {
        recovery = { state: "ready", unverifiedEnvelopes: 0 };
        return recovery;
      },
    });

    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(subject.retryCredentialRecovery).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  });

  it("offers explicit full reset after an uncertain per-slot deletion", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      deleteCredential: async () => ({
        slot: "openrouter",
        status: "uncertain",
        reason: "storage-uncertain",
      }),
    });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );
    await screen.findByText(
      "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.",
    );

    expect(screen.getByRole("button", { name: "Delete the Anthropic credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the OpenRouter credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    const reset = screen.getByRole("button", { name: "Remove all credentials" });
    expect(reset).toBeEnabled();

    await user.click(reset);
    const confirmation = screen.getByRole("group", { name: "Remove all credentials?" });
    await waitFor(() =>
      expect(within(confirmation).getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    await user.click(within(confirmation).getByRole("button", { name: "Remove all credentials" }));

    await waitFor(() => expect(subject.resetAllCredentials).toHaveBeenCalledOnce());
  });

  it("shows an inline recovery path when secure storage refuses credential deletion", async () => {
    const user = userEvent.setup();
    let recovery: CredentialRecoveryStatus = { state: "ready", unverifiedEnvelopes: 0 };
    await renderSettings({
      credentialRecoveryStatus: async () => recovery,
      deleteCredential: async () => {
        recovery = { state: "unavailable" };
        return {
          credential: "openrouter",
          status: "refused",
          reason: "encryption-unavailable",
        };
      },
    });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );

    const feedback = await screen.findByText(
      "The credential was retained because secure storage could not confirm its encryption key.",
    );
    expect(feedback).toHaveAttribute("role", "status");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Remove all credentials" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete the OpenRouter credential" })).toBeDisabled();
    expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
      status: "error",
      kind: "delete",
      reason: "encryption-unavailable",
      recovery: { state: "unavailable" },
      repairCredential: null,
    });
  });

  it("cross-locks setup changes while deletion is confirmed and pending", async () => {
    const user = userEvent.setup();
    const deletion = deferred<CredentialDeleteResult>();
    const subject = await renderSettings({ deleteCredential: () => deletion.promise });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Change the OpenRouter credential" })).toBeDisabled();

    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );
    await waitFor(() => expect(subject.deleteCredential).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.getByRole("combobox", { name: /Provider/u })).toBeDisabled();
    expect(coach.getByRole("combobox", { name: /^Model$/u })).toBeDisabled();
    await user.click(coach.getByRole("combobox", { name: /Provider/u }));
    expect(screen.queryByRole("option", { name: "OpenRouter" })).not.toBeInTheDocument();
    expect(subject.applyLlmSelection).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();

    act(() =>
      deletion.resolve({
        credential: "openrouter",
        status: "refused",
        reason: "storage-failed",
      }),
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Change the OpenRouter credential" }),
      ).toBeEnabled();
    });
  });

  it("cross-locks delete and saved-key changes while onboarding mutates credentials", async () => {
    await renderSettings();

    act(() => {
      useEnduragentStore.setState((state) => ({
        onboarding: {
          ...state.onboarding,
          wizard: { ...state.onboarding.wizard, busy: true },
        },
      }));
    });

    expect(screen.getByRole("button", { name: "Delete the Anthropic credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the OpenRouter credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Change the OpenRouter credential" })).toBeDisabled();

    act(() => {
      useEnduragentStore.setState((state) => ({
        onboarding: {
          ...state.onboarding,
          wizard: { ...state.onboarding.wizard, busy: false },
        },
      }));
    });
    expect(screen.getByRole("button", { name: "Delete the Anthropic credential" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete the OpenRouter credential" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Change the OpenRouter credential" })).toBeEnabled();
  });

  it("confirms in two steps and restores focus when cancelled", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();

    const remove = screen.getByRole("button", { name: "Delete the OpenRouter credential" });
    await user.click(remove);

    expect(screen.getByText("Delete the OpenRouter credential?")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    });
    expect(subject.deleteCredential).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Delete the OpenRouter credential" }),
      ).toHaveFocus();
    });
    expect(screen.getByText("Credential deletion cancelled.")).toBeInTheDocument();
  });

  it("deletes on the second confirmation and announces the outcome", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );

    await waitFor(() => {
      expect(subject.deleteCredential).toHaveBeenCalledWith({ credential: "openrouter" });
    });
    await waitFor(() => {
      expect(screen.getByText("Credential deleted locally.")).toBeInTheDocument();
    });
  });

  it("returns focus to the matching setup action after active deletion", async () => {
    const user = userEvent.setup();
    await renderSettings();

    await user.click(screen.getByRole("button", { name: "Delete the Anthropic credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the Anthropic credential" }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toHaveFocus();
    });
  });

  it("restores focus to the Intervals Delete action when confirmation is escaped", async () => {
    const user = userEvent.setup();
    await renderSettings();

    const remove = screen.getByRole("button", {
      name: "Disconnect Intervals.icu",
    });
    await user.click(remove);
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());

    await user.keyboard("{Escape}");

    await waitFor(() => expect(remove).toHaveFocus());
    expect(screen.queryByText("Disconnect Intervals.icu?")).toBeNull();
  });

  it("opens and focuses first-time Intervals setup after deletion without lowering durable readiness", async () => {
    const user = userEvent.setup();
    let intervalsConfigured = true;
    const subject = await renderSettings({
      runtime: () =>
        snapshot({
          intervals: {
            athlete_id: "i1",
            credential_configured: intervalsConfigured,
            managedByEnvironment: { athleteId: false },
          },
        }),
      deleteCredential: async () => {
        intervalsConfigured = false;
        return {
          credential: "intervals-icu",
          status: "deleted",
          cleanupPending: false,
          revoke: "revoked",
        };
      },
      onDeleted: () => {
        useEnduragentStore.setState((state) => ({
          onboarding: {
            ...state.onboarding,
            wizard: {
              ...state.onboarding.wizard,
              credentialStatus: {
                ...state.onboarding.wizard.credentialStatus,
                "intervals-icu": "missing",
              },
            },
          },
        }));
      },
    });

    await user.click(screen.getByRole("button", { name: "Disconnect Intervals.icu" }));
    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    await waitFor(() => {
      expect(subject.deleteCredential).toHaveBeenCalledWith({ credential: "intervals-icu" });
      expect(subject.onDeleted).toHaveBeenCalledOnce();
      expect(
        screen.getByText("Disconnected. Enduragent’s access was revoked on Intervals.icu."),
      ).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Connect Intervals.icu" })).toHaveFocus();
    });
    expect(screen.getByRole("button", { name: "Connect Intervals.icu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(useEnduragentStore.getState().onboarding.readiness.trainingData).toBe(true);
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
    const trainingRow = document.querySelector<HTMLElement>('[data-setup-row="training"]');
    expect(trainingRow, "kept rides should leave the training row ready").toHaveAttribute(
      "data-state",
      "ready",
    );
    expect(trainingRow).toHaveTextContent("Rides saved on this Mac · connect to sync new ones");
    expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
      status: "deleted",
      focus: null,
    });
  });

  it("globally locks credentials and clears an open provider secret after uncertain deletion", async () => {
    const user = userEvent.setup();
    await renderSettings({
      deleteCredential: async () => ({
        slot: "openrouter",
        status: "uncertain",
        reason: "storage-uncertain",
      }),
    });

    await user.click(screen.getByRole("button", { name: "Change the OpenRouter credential" }));
    await user.click(await screen.findByRole("button", { name: "Paste a key instead" }));
    const secret = await screen.findByLabelText("OpenRouter API key");
    await user.type(secret, "synthetic-openrouter-secret");
    expect(secret).toHaveValue("synthetic-openrouter-secret");

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );

    const feedback = await screen.findByText(
      "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.",
    );
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback.textContent?.toLowerCase()).not.toContain("credential deleted");
    expect(feedback.textContent?.toLowerCase()).not.toContain("remains stored");
    expect(feedback.textContent?.toLowerCase()).not.toContain("was not deleted");
    await waitFor(() => expect(feedback.parentElement).toHaveFocus());
    await waitFor(() => {
      expect(document.querySelector('[data-setup-panel="api-key"]')).toBeNull();
      expect(secret).toHaveValue("");
      expect(useEnduragentStore.getState().onboarding.draft?.provider.provider).toBe("anthropic");
    });
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the Anthropic credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Change the OpenRouter credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the OpenRouter credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    await user.click(screen.getByRole("button", { name: "Reload credential status" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Change the OpenRouter credential" }),
      ).toBeEnabled();
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toHaveFocus();
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled();
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });

  it("fails closed and requires reload when the delete bridge rejects", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      deleteCredential: async () => {
        throw new Error("synthetic bridge rejection");
      },
    });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );

    const feedback = await screen.findByText(
      "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.",
    );
    await waitFor(() => expect(feedback.parentElement).toHaveFocus());
    expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
      status: "error",
      kind: "delete",
      reason: "storage-uncertain",
      repairCredential: "openrouter",
    });
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    await user.click(screen.getByRole("button", { name: "Reload credential status" }));
    await waitFor(() => {
      expect(subject.onReconciled).toHaveBeenCalledOnce();
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });

  it("reconnects by itself when deletion leaves saved and active runtime state diverged", async () => {
    const user = userEvent.setup();
    let coachReachable = true;
    const subject = await renderSettings({
      deleteCredential: async () => ({
        credential: "anthropic",
        status: "refused",
        reason: "runtime-state-diverged",
      }),
      loadCredentialStatuses: async () => {
        if (!coachReachable) throw new Error("synthetic coach outage");
        return [
          { slot: "anthropic", state: "configured", runtimeState: "active" },
          { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
        ];
      },
    });

    coachReachable = false;
    await user.click(screen.getByRole("button", { name: "Delete the Anthropic credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the Anthropic credential" }),
    );

    const feedback = await screen.findByText(
      "The credential was not deleted. Reconnecting to the coach…",
    );
    await waitFor(() => expect(feedback.parentElement).toHaveFocus());
    expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
      status: "error",
      kind: "delete",
      reason: "runtime-state-diverged",
      repairCredential: { retrying: "anthropic", failedResends: 0 },
    });
    expect(screen.queryByRole("button", { name: "Reload credential status" })).toBeNull();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(true);

    coachReachable = true;
    await screen.findByText(
      "The coach could not stop using this credential safely. It was not deleted.",
      undefined,
      { timeout: 4_000 },
    );
    expect(subject.onReconciled).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });

  it("asks for a reload when the coach answers but the key is still not in use", async () => {
    const user = userEvent.setup();
    let anthropicRuntime: "active" | "failed" = "active";
    await renderSettings({
      deleteCredential: async () => {
        anthropicRuntime = "failed";
        return { credential: "anthropic", status: "refused", reason: "runtime-state-diverged" };
      },
      loadCredentialStatuses: async () => [
        { slot: "anthropic", state: "configured", runtimeState: anthropicRuntime },
        { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
      ],
    });

    await user.click(screen.getByRole("button", { name: "Delete the Anthropic credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the Anthropic credential" }),
    );

    await screen.findByText(
      "The app could not confirm which credential is saved and active. Reconnect and reload, then try again.",
      undefined,
      { timeout: 4_000 },
    );
    expect(screen.getByRole("button", { name: "Reload credential status" })).toBeEnabled();
    expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
      repairCredential: "anthropic",
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(false);
  });

  it("disconnects Intervals.icu with a busy confirmation and a warning when revoke fails", async () => {
    const user = userEvent.setup();
    let finish!: (result: CredentialDeleteResult) => void;
    const subject = await renderSettings({
      deleteCredential: () =>
        new Promise<CredentialDeleteResult>((resolve) => {
          finish = resolve;
        }),
    });

    const disconnect = screen.getByRole("button", { name: "Disconnect Intervals.icu" });
    expect(disconnect).toHaveTextContent("Disconnect");
    await user.click(disconnect);
    const confirmation = document.querySelector<HTMLElement>(
      '[data-inline-confirmation="delete-intervals-icu"]',
    );
    if (confirmation === null) throw new Error("Disconnect confirmation is missing");
    expect(within(confirmation).getByText("Disconnect Intervals.icu?")).toBeInTheDocument();
    expect(within(confirmation).getByRole("button", { name: "Cancel" })).toBeEnabled();
    await user.click(within(confirmation).getByRole("button", { name: "Disconnect" }));

    await waitFor(() => {
      expect(within(confirmation).getByRole("button", { name: "Disconnecting…" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });
    expect(within(confirmation).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(subject.deleteCredential).toHaveBeenCalledWith({ credential: "intervals-icu" });

    await act(async () => {
      finish({
        credential: "intervals-icu",
        status: "deleted",
        cleanupPending: false,
        revoke: "failed",
      });
    });

    const feedback = await screen.findByText(
      "Disconnected on this Mac, but Enduragent couldn’t reach Intervals.icu to revoke its access. You can remove Enduragent there under Settings → Apps.",
    );
    expect(feedback).toHaveAttribute("data-tone", "warning");
    expect(feedback).toHaveClass("text-warn");
  });

  it("tells a legacy API-key athlete that the key keeps working on Intervals.icu", async () => {
    const user = userEvent.setup();
    await renderSettings({
      deleteCredential: async () => ({
        credential: "intervals-icu",
        status: "deleted",
        cleanupPending: false,
        revoke: "not-signed-in",
      }),
    });

    await user.click(screen.getByRole("button", { name: "Disconnect Intervals.icu" }));
    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    const feedback = await screen.findByText(
      "Disconnected and removed the API key from this Mac. It works on Intervals.icu until you delete it there.",
    );
    expect(feedback).not.toHaveAttribute("data-tone");
  });

  it("keeps Intervals secrets out of the DOM and preserves repair feedback after uncertainty", async () => {
    const user = userEvent.setup();
    await renderSettings({
      deleteCredential: async () => ({
        slot: "intervals-icu",
        status: "uncertain",
        reason: "storage-uncertain",
      }),
    });

    expect(screen.queryByLabelText("Intervals.icu API key")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Disconnect Intervals.icu" }));
    expect(screen.getByText("Disconnect Intervals.icu?")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Enduragent’s access is revoked on Intervals.icu and the sign-in is removed. Your synced rides and your conversation with the coach stay on this Mac.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    const feedback = await screen.findByText(
      "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.",
    );
    await waitFor(() => {
      expect(feedback.parentElement).toHaveFocus();
      expect(document.querySelector('[data-setup-panel="training"]')).toBeNull();
    });
    expect(screen.queryByLabelText("Intervals.icu API key")).toBeNull();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the Anthropic credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Change the OpenRouter credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the OpenRouter credential" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    await user.click(screen.getByRole("button", { name: "Reload credential status" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Setup" })).toHaveFocus();
      expect(
        screen.getByRole("button", { name: "Change the OpenRouter credential" }),
      ).toBeEnabled();
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled();
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });

  it("keeps the repair lock and feedback through pending and failed reloads", async () => {
    const user = userEvent.setup();
    const pendingReload = deferred<readonly CredentialSlotStatus[]>();
    const statuses = [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
      { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
    ] as const;
    const loadCredentialStatuses = vi
      .fn<() => Promise<readonly CredentialSlotStatus[]>>()
      .mockResolvedValueOnce(statuses)
      .mockImplementationOnce(() => pendingReload.promise)
      .mockResolvedValueOnce(statuses);
    await renderSettings({
      loadCredentialStatuses,
      deleteCredential: async () => ({
        slot: "openrouter",
        status: "uncertain",
        reason: "storage-uncertain",
      }),
    });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );
    const message =
      "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.";
    const feedback = await screen.findByText(message);
    const reload = screen.getByRole("button", { name: "Reload credential status" });

    await user.click(reload);
    await waitFor(() => {
      expect(loadCredentialStatuses).toHaveBeenCalledTimes(2);
      expect(reload).toBeDisabled();
      expect(feedback.parentElement).toHaveFocus();
    });
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    act(() => pendingReload.reject(new Error("synthetic reload failure")));
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
        status: "error",
        kind: "load",
        repairCredential: "openrouter",
      });
      expect(screen.getByRole("button", { name: "Reload credential status" })).toBeEnabled();
      expect(screen.getByText(message).parentElement).toHaveFocus();
    });
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    await user.click(screen.getByRole("button", { name: "Reload credential status" }));
    await waitFor(() => {
      expect(loadCredentialStatuses).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled();
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });

  it("keeps repair locked when readiness reconciliation fails", async () => {
    const user = userEvent.setup();
    const reconcileReadiness = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("synthetic readiness refresh failure"))
      .mockResolvedValueOnce();
    const subject = await renderSettings({
      deleteCredential: async () => ({
        slot: "openrouter",
        status: "uncertain",
        reason: "storage-uncertain",
      }),
      onReconciled: reconcileReadiness,
    });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );
    await user.click(await screen.findByRole("button", { name: "Reload credential status" }));

    await waitFor(() => {
      expect(subject.onReconciled).toHaveBeenCalledOnce();
      expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
        status: "error",
        kind: "load",
        repairCredential: "openrouter",
      });
    });
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    await user.click(screen.getByRole("button", { name: "Reload credential status" }));
    await waitFor(() => {
      expect(subject.onReconciled).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled();
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });

  it("preserves repair across navigation until re-entry reload succeeds", async () => {
    const user = userEvent.setup();
    const reentryReload = deferred<readonly CredentialSlotStatus[]>();
    const statuses = [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
      { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
    ] as const;
    const loadCredentialStatuses = vi
      .fn<() => Promise<readonly CredentialSlotStatus[]>>()
      .mockResolvedValueOnce(statuses)
      .mockImplementationOnce(() => reentryReload.promise);
    harness = createHarness({
      loadCredentialStatuses,
      deleteCredential: async () => ({
        slot: "openrouter",
        status: "uncertain",
        reason: "storage-uncertain",
      }),
    });
    const firstVisit = await render(<SettingsView />);
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.credentials.status).toBe("ready");
    });

    await user.click(screen.getByRole("button", { name: "Delete the OpenRouter credential" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }),
    );
    await screen.findByRole("button", { name: "Reload credential status" });
    firstVisit.unmount();

    expect(useEnduragentStore.getState().settings.credentials).toEqual({
      status: "closed",
      repairCredential: "openrouter",
    });
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    await render(<SettingsView />);
    await waitFor(() => expect(loadCredentialStatuses).toHaveBeenCalledTimes(2));
    expect(useEnduragentStore.getState().settings.credentials).toMatchObject({
      status: "loading",
      repairCredential: "openrouter",
    });
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeDisabled();
    expect(
      screen.getByText(
        "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.",
      ).parentElement,
    ).toHaveFocus();
    expect(setupReady(useEnduragentStore.getState())).toBe(false);

    act(() => reentryReload.resolve(statuses));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled();
    });
    expect(harness.onReconciled).toHaveBeenCalledOnce();
    expect(setupReady(useEnduragentStore.getState())).toBe(true);
  });
});

describe("disconnecting a sign-in Intervals.icu stopped accepting", () => {
  const REJECTED_HEADLINE = "Intervals.icu needs you to sign in again";

  type IntervalsRuntimeState = "rejected" | "accepted" | "removed";

  function intervalsRuntime(state: () => IntervalsRuntimeState) {
    return () =>
      snapshot({
        intervals: {
          athlete_id: "i1",
          credential_configured: state() !== "removed",
          ...(state() === "rejected" ? { credential_rejected: true } : {}),
          managedByEnvironment: { athleteId: false },
        },
      });
  }

  function signInHealth() {
    const wired: { health?: IntervalsSignInHealth } = {};
    return {
      wrapClients(clients: DesktopCoachClientProvider): DesktopCoachClientProvider {
        wired.health = createIntervalsSignInHealth(clients, useEnduragentStore);
        return wired.health.clients;
      },
      async refresh(): Promise<void> {
        const health = wired.health;
        if (health === undefined) throw new Error("Sign-in health is not wired");
        await act(async () => {
          await health.refresh();
        });
      },
    };
  }

  async function confirmDisconnect(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(
      within(trainingRow()).getByRole("button", { name: "Disconnect Intervals.icu" }),
    );
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Disconnecting…" })).toBeInTheDocument();
    });
  }

  function markIntervalsMissing(): void {
    useEnduragentStore.setState((state) => ({
      onboarding: {
        ...state.onboarding,
        wizard: {
          ...state.onboarding.wizard,
          credentialStatus: {
            ...state.onboarding.wizard.credentialStatus,
            "intervals-icu": "missing",
          },
        },
      },
    }));
  }

  function trainingRow(): HTMLElement {
    const row = document.querySelector<HTMLElement>('[data-setup-row="training"]');
    if (row === null) throw new Error("Intervals.icu row is missing");
    return row;
  }

  function syncNotice(): HTMLElement {
    const notice = document.querySelector<HTMLElement>("[data-sync-chip]");
    if (notice === null) throw new Error("Sidebar sync notice is missing");
    return notice;
  }

  it("offers Disconnect, revokes, and clears the warning in Settings and the sidebar", async () => {
    const user = userEvent.setup();
    let runtimeState: IntervalsRuntimeState = "rejected";
    const deleting = deferred<CredentialDeleteResult>();
    const subject = await renderSettings({
      wrapClients: signInHealth().wrapClients,
      runtime: intervalsRuntime(() => runtimeState),
      deleteCredential: () => deleting.promise,
      onDeleted: markIntervalsMissing,
    });
    await render(<SyncChip />);

    await waitFor(() => {
      expect(trainingRow()).toHaveAttribute("data-state", "attention");
    });
    expect(syncNotice()).toHaveAttribute("data-status", "attention");
    expect(syncNotice()).toHaveTextContent(REJECTED_HEADLINE);
    const signInAgain = within(trainingRow()).getByRole("button", { name: "Sign in again" });
    const disconnect = within(trainingRow()).getByRole("button", {
      name: "Disconnect Intervals.icu",
    });
    expect(disconnect).toHaveTextContent("Disconnect");
    expect(disconnect).toBeEnabled();
    expect(signInAgain).toBeEnabled();

    await user.click(disconnect);
    expect(screen.getByText("Disconnect Intervals.icu?")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Enduragent’s access is revoked on Intervals.icu and the sign-in is removed. Your synced rides and your conversation with the coach stay on this Mac.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(signInAgain).toBeDisabled();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(disconnect).toHaveFocus());
    expect(screen.queryByText("Disconnect Intervals.icu?")).toBeNull();
    expect(signInAgain).toBeEnabled();

    await user.click(disconnect);
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Disconnecting…" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });
    expect(disconnect).toBeDisabled();
    expect(signInAgain).toBeDisabled();
    expect(subject.deleteCredential).toHaveBeenCalledWith({ credential: "intervals-icu" });

    runtimeState = "removed";
    await act(async () => {
      deleting.resolve({
        credential: "intervals-icu",
        status: "deleted",
        cleanupPending: false,
        revoke: "already-invalid",
      });
    });

    const feedback = await screen.findByText(
      "Disconnected. Enduragent’s access was revoked on Intervals.icu.",
    );
    expect(feedback).not.toHaveAttribute("data-tone");
    expect(screen.queryByText(/Settings → Apps/u)).toBeNull();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Connect Intervals.icu" })).toHaveFocus();
    });
    expect(trainingRow()).toHaveAttribute("data-state", "ready");
    expect(trainingRow()).toHaveTextContent("Rides saved on this Mac · connect to sync new ones");
    expect(
      within(trainingRow()).getByRole("button", { name: "Connect Intervals.icu" }),
    ).toBeEnabled();
    expect(within(trainingRow()).queryByRole("button", { name: "Sign in again" })).toBeNull();
    expect(
      within(trainingRow()).queryByRole("button", { name: "Disconnect Intervals.icu" }),
    ).toBeNull();
    expect(syncNotice()).not.toHaveAttribute("data-status", "attention");
    expect(syncNotice()).not.toHaveTextContent(REJECTED_HEADLINE);
    expect(syncNotice().querySelector("[data-sync-sign-in-again]")).toBeNull();
    expect(useEnduragentStore.getState().intervalsSignInRejected).toBe(false);
  });

  it("keeps the warning, never Connected, until the disconnect finishes", async () => {
    const user = userEvent.setup();
    let runtimeState: IntervalsRuntimeState = "rejected";
    const health = signInHealth();
    const deleting = deferred<CredentialDeleteResult>();
    const setupRefresh = deferred<void>();
    await renderSettings({
      wrapClients: health.wrapClients,
      runtime: intervalsRuntime(() => runtimeState),
      deleteCredential: () => deleting.promise,
      onDeleted: async () => {
        await setupRefresh.promise;
        markIntervalsMissing();
      },
    });
    await render(<SyncChip />);
    await waitFor(() => {
      expect(trainingRow()).toHaveAttribute("data-state", "attention");
    });

    await confirmDisconnect(user);

    runtimeState = "removed";
    await health.refresh();
    expect(useEnduragentStore.getState().intervalsSignInRejected).toBe(false);
    expect(trainingRow()).toHaveAttribute("data-state", "attention");
    expect(trainingRow()).not.toHaveTextContent("Connected");

    await act(async () => {
      deleting.resolve({
        credential: "intervals-icu",
        status: "deleted",
        cleanupPending: false,
        revoke: "already-invalid",
      });
    });
    expect(trainingRow()).toHaveAttribute("data-state", "attention");
    expect(trainingRow()).not.toHaveTextContent("Connected");

    await act(async () => {
      setupRefresh.resolve();
    });
    await waitFor(() => {
      expect(trainingRow()).toHaveAttribute("data-state", "ready");
    });
    expect(trainingRow()).toHaveTextContent("Rides saved on this Mac · connect to sync new ones");
    expect(syncNotice()).not.toHaveTextContent(REJECTED_HEADLINE);
    expect(useEnduragentStore.getState().intervalsSignInRejected).toBe(false);
  });

  it("follows intervals.icu again once a refused disconnect ends", async () => {
    const user = userEvent.setup();
    let runtimeState: IntervalsRuntimeState = "rejected";
    const health = signInHealth();
    const deleting = deferred<CredentialDeleteResult>();
    await renderSettings({
      wrapClients: health.wrapClients,
      runtime: intervalsRuntime(() => runtimeState),
      deleteCredential: () => deleting.promise,
    });
    await waitFor(() => {
      expect(trainingRow()).toHaveAttribute("data-state", "attention");
    });

    await confirmDisconnect(user);

    runtimeState = "accepted";
    await health.refresh();
    expect(useEnduragentStore.getState().intervalsSignInRejected).toBe(false);
    expect(trainingRow()).toHaveAttribute("data-state", "attention");

    await act(async () => {
      deleting.resolve({
        credential: "intervals-icu",
        status: "refused",
        reason: "storage-failed",
      });
    });

    expect(
      await screen.findByText(
        "The credential is still saved because deleting it did not finish. Try again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(trainingRow()).toHaveAttribute("data-state", "ready");
    });
    expect(within(trainingRow()).queryByRole("button", { name: "Sign in again" })).toBeNull();
  });

  it("keeps Disconnect unavailable while signing in again", async () => {
    const user = userEvent.setup();
    const statuses = [
      { slot: "anthropic", state: "configured", runtimeState: "active" },
      { slot: "intervals-icu", state: "configured", runtimeState: "active" },
    ] as const;
    const signIn = deferred<IntervalsCredentialMutationResult>();
    const bridge = testBridge(async () => ({ status: "configured", runtimeReady: true }));
    bridge.credentialStatuses.mockResolvedValue(statuses);
    bridge.signInWithIntervals.mockImplementation(() => signIn.promise);
    const onboardingView = createOnboardingViewAdapter({
      publish: (next) => useEnduragentStore.getState().setOnboarding(next),
    });
    const onboarding = createOnboardingController({
      bridge,
      credentials: credentialDrafts,
      view: onboardingView.view,
      focusOpener: vi.fn(),
    });
    useEnduragentStore.getState().bindOnboardingActions(onboarding);

    try {
      await act(async () => onboarding.open());
      await renderSettings({
        wrapClients: signInHealth().wrapClients,
        runtime: intervalsRuntime(() => "rejected"),
      });
      await waitFor(() => {
        expect(trainingRow()).toHaveAttribute("data-state", "attention");
      });
      const disconnect = within(trainingRow()).getByRole("button", {
        name: "Disconnect Intervals.icu",
      });
      expect(disconnect).toBeEnabled();

      await user.click(within(trainingRow()).getByRole("button", { name: "Sign in again" }));
      await user.click(
        within(
          document.querySelector<HTMLElement>('[data-setup-panel="training"]') ?? document.body,
        ).getByRole("button", { name: "Sign in with Intervals.icu" }),
      );
      await waitFor(() => expect(bridge.signInWithIntervals).toHaveBeenCalledOnce());
      expect(disconnect).toBeDisabled();
      expect(within(trainingRow()).getByRole("button", { name: "Sign in again" })).toBeDisabled();

      await act(async () => {
        signIn.resolve({ outcome: "refused", reason: "sign-in-cancelled", current: statuses[1] });
      });
      await waitFor(() => expect(disconnect).toBeEnabled());
      expect(trainingRow()).toHaveAttribute("data-state", "attention");
    } finally {
      onboarding.dispose();
      onboardingView.dispose();
      useEnduragentStore.getState().bindOnboardingActions(null);
    }
  });
});

describe("keyless provider status", () => {
  it("omits the separate Claude subscription row and signed-in identity", async () => {
    await renderSettings({
      runtime: () =>
        snapshot({
          llm: { provider: "claude-cli", model: "sonnet", credential_configured: true },
        }),
      credentialStatuses: [],
      claudeCliStatus: async () => ({
        state: "ready",
        email: "athlete@example.test",
        plan: "Max",
        version: "2.1.0",
      }),
    });

    expect(document.querySelector('[data-provider="claude-cli"]')).toBeNull();
    expect(screen.queryByText(/athlete@example\.test/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
  });

  it("omits the separate Claude status row for API-key billing", async () => {
    await renderSettings({
      runtime: () =>
        snapshot({
          llm: { provider: "claude-cli", model: "sonnet", credential_configured: true },
        }),
      credentialStatuses: [],
      claudeCliStatus: async () => ({ state: "ready-api-key" }),
    });

    expect(document.querySelector('[data-provider="claude-cli"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
  });

  it("keeps credential-backed providers free of status rows", async () => {
    await renderSettings();

    expect(document.querySelector('[data-provider="claude-cli"]')).toBeNull();
  });
});

describe("coach route", () => {
  function savedOn(
    model: string,
    saved:
      | { readonly kind: "listed" | "custom" }
      | { readonly kind: "retired"; readonly replacedBy: string | null },
  ): () => OnboardingLlmConfiguration {
    return () => ({
      ...llmConfiguration(),
      providers: [
        {
          provider: "anthropic",
          defaultModel: "claude-sonnet-5-5",
          models: [
            { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
            { value: "claude-opus-5-5", label: "Claude Opus 5.5" },
          ],
        },
        ...llmConfiguration().providers.slice(1),
      ],
      active: { provider: "anthropic", model, ...saved },
    });
  }

  it("names a retired saved model, keeps it, and switches only when asked", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      llm: savedOn("claude-opus-5", { kind: "retired", replacedBy: "claude-opus-5-5" }),
    });
    const coach = within(screen.getByRole("region", { name: "Coach" }));

    expect(coach.getByRole("combobox", { name: /^Model$/u })).toHaveTextContent(
      "claude-opus-5 (no longer listed)",
    );
    expect(coach.getByRole("combobox", { name: /^Model$/u })).toHaveAccessibleDescription(
      "claude-opus-5 is no longer on the model list. Your coach keeps using it until you switch.",
    );
    expect(coach.queryByRole("status")).toBeNull();
    expect(coach.queryByLabelText("Custom model name")).toBeNull();
    expect(coach.getByText("Anthropic → claude-opus-5")).toBeInTheDocument();
    expect(
      coach.getByText(
        "claude-opus-5 is no longer on the model list. Your coach keeps using it until you switch.",
      ),
    ).toBeInTheDocument();
    expect(subject.applyLlmSelection).not.toHaveBeenCalled();

    await user.click(coach.getByRole("button", { name: "Switch to Claude Opus 5.5" }));

    await waitFor(() => {
      expect(subject.applyLlmSelection).toHaveBeenCalledExactlyOnceWith({
        catalogRevision: 7,
        provider: "anthropic",
        model: "claude-opus-5-5",
        endpoint: { mode: "automatic" },
      });
    });
    expect(await coach.findByText("Anthropic → Claude Opus 5.5")).toBeInTheDocument();
    expect(coach.queryByText(/is no longer on the model list/u)).toBeNull();
    expect(coach.queryByRole("button", { name: /^Switch to/u })).toBeNull();
  });

  it("offers no switch when the list names no replacement for the retired model", async () => {
    const user = userEvent.setup();
    await renderSettings({
      llm: savedOn("claude-fable-5-1", { kind: "retired", replacedBy: null }),
    });
    const coach = within(screen.getByRole("region", { name: "Coach" }));

    expect(coach.getByRole("combobox", { name: /^Model$/u })).toHaveTextContent(
      "claude-fable-5-1 (no longer listed)",
    );
    expect(
      coach.getByText(
        "claude-fable-5-1 is no longer on the model list. Your coach keeps using it until you pick another.",
      ),
    ).toBeInTheDocument();
    expect(coach.queryByRole("button", { name: /^Switch to/u })).toBeNull();

    await user.click(coach.getByRole("combobox", { name: /^Model$/u }));
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(options).toEqual([
      "Claude Sonnet 5.5",
      "Claude Opus 5.5",
      "claude-fable-5-1 (no longer listed)",
      "Other model…",
    ]);
  });

  it("shows a listed saved model without the retired note", async () => {
    await renderSettings({ llm: savedOn("claude-opus-5-5", { kind: "listed" }) });
    const coach = within(screen.getByRole("region", { name: "Coach" }));

    expect(coach.getByRole("combobox", { name: /^Model$/u })).toHaveTextContent("Claude Opus 5.5");
    expect(coach.getByRole("combobox", { name: /^Model$/u })).not.toHaveAccessibleDescription();
    expect(coach.queryByText(/no longer/u)).toBeNull();
  });

  it("shows a typed saved model as Other without the retired note", async () => {
    await renderSettings({ llm: savedOn("athlete/typed-model", { kind: "custom" }) });
    const coach = within(screen.getByRole("region", { name: "Coach" }));

    expect(coach.getByRole("combobox", { name: /^Model$/u })).toHaveTextContent("Other model…");
    expect(coach.getByLabelText("Custom model name")).toHaveValue("athlete/typed-model");
    expect(coach.queryByText(/no longer/u)).toBeNull();
  });

  it("saves a custom model through the sentinel option", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();

    await user.click(screen.getByRole("combobox", { name: /^Model$/u }));
    await user.click(await screen.findByRole("option", { name: "Other model…" }));
    const custom = await screen.findByLabelText("Custom model name");
    await waitFor(() => {
      expect(custom).toHaveFocus();
    });
    await user.type(custom, "vendor/experimental");
    expect(subject.applyLlmSelection).not.toHaveBeenCalled();
    await user.tab();

    await waitFor(() => {
      expect(subject.applyLlmSelection).toHaveBeenCalledWith({
        catalogRevision: 7,
        provider: "anthropic",
        model: "vendor/experimental",
        endpoint: { mode: "automatic" },
      });
    });
    expect(await screen.findByText("Coach settings saved.")).toBeInTheDocument();
  });

  it("removes the save action and automatic endpoint row", async () => {
    await renderSettings();
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.queryByRole("button", { name: "Save coach route" })).not.toBeInTheDocument();
    expect(coach.queryByText("Endpoint")).not.toBeInTheDocument();
    expect(coach.queryByText("Automatic")).not.toBeInTheDocument();
    expect(coach.queryByRole("button")).not.toBeInTheDocument();
  });

  it("commits valid custom text with Enter and rejects invalid blur or Enter", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();
    await user.click(screen.getByRole("combobox", { name: /^Model$/u }));
    await user.click(await screen.findByRole("option", { name: "Other model…" }));
    const custom = await screen.findByLabelText("Custom model name");
    await user.type(custom, "   ");
    await user.keyboard("{Enter}");
    await user.tab();
    expect(subject.applyLlmSelection).not.toHaveBeenCalled();
    expect(custom).toHaveAttribute("aria-invalid", "true");
    await user.clear(custom);
    await user.type(custom, "vendor/keyboard-model");
    expect(subject.applyLlmSelection).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await screen.findByText("Coach settings saved.");
    await user.tab();
    expect(subject.applyLlmSelection).toHaveBeenCalledOnce();
    expect(subject.applyLlmSelection).toHaveBeenCalledWith({
      catalogRevision: 7,
      provider: "anthropic",
      model: "vendor/keyboard-model",
      endpoint: { mode: "automatic" },
    });
  });

  it("keeps coach controls editable and other settings locked throughout rapid saves", async () => {
    const user = userEvent.setup();
    const first = deferred<OnboardingLlmSelectionResult>();
    const second = deferred<OnboardingLlmSelectionResult>();
    const apply = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const subject = await renderSettings({ applyLlmSelection: apply });
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    await user.click(coach.getByRole("combobox", { name: /^Model$/u }));
    await user.click(await screen.findByRole("option", { name: /Synthetic fast/u }));
    await waitFor(() => expect(subject.applyLlmSelection).toHaveBeenCalledOnce());
    expect(coach.getByRole("combobox", { name: /Provider/u })).toBeEnabled();
    expect(coach.getByRole("combobox", { name: /^Model$/u })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    await user.click(coach.getByRole("combobox", { name: /^Model$/u }));
    await user.click(await screen.findByRole("option", { name: /^Synthetic$/u }));
    expect(coach.queryByText("Active")).not.toBeInTheDocument();
    first.resolve({ status: "configured", runtimeReady: true });
    await waitFor(() => expect(subject.applyLlmSelection).toHaveBeenCalledTimes(2));
    expect(coach.queryByText("Active")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
    second.resolve({ status: "configured", runtimeReady: true });
    await screen.findByText("Coach settings saved.");
    expect(coach.getByText("Active")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeEnabled();
  });

  it("retries a failed automatic save without reselecting the model", async () => {
    const user = userEvent.setup();
    const apply = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue({ status: "configured", runtimeReady: true });
    const subject = await renderSettings({ applyLlmSelection: apply });
    const coach = within(screen.getByRole("region", { name: "Coach" }));
    await user.click(coach.getByRole("combobox", { name: /^Model$/u }));
    await user.click(await screen.findByRole("option", { name: /Synthetic fast/u }));
    await user.click(await coach.findByRole("button", { name: "Retry" }));
    await screen.findByText("Coach settings saved.");
    expect(subject.applyLlmSelection).toHaveBeenCalledTimes(2);
  });

  it("focuses the setup area when the provider needs a credential", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      applyLlmSelection: async () => ({ status: "refused", reason: "credential-required" }),
    });

    await user.click(screen.getByRole("combobox", { name: /Provider/u }));
    await user.click(await screen.findByRole("option", { name: "OpenRouter" }));

    const openSetup = await within(screen.getByRole("region", { name: "Coach" })).findByRole(
      "button",
      { name: "Review setup" },
    );
    await user.click(openSetup);
    expect(subject.openSetup).toHaveBeenCalledTimes(1);
  });

  it("keeps the route active when the active provider is outside the catalogue", async () => {
    await renderSettings({
      llm: () => ({
        ...llmConfiguration(),
        active: { provider: "codex-agent", model: "synthetic-codex", kind: "custom" },
      }),
    });

    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.getByText("Codex agent (experimental) → synthetic-codex")).toBeInTheDocument();
    expect(coach.getByText("Active")).toHaveAttribute("data-state", "active");
    expect(
      coach.getByText("Currently active: Codex agent (experimental) · synthetic-codex"),
    ).toBeInTheDocument();
    expect(coach.queryByText("Not configured")).toBeNull();
  });

  it("requires a supported provider change for an active Windows Codex-agent profile", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      codexAgentSupported: false,
      llm: () => ({
        ...llmConfiguration(),
        active: { provider: "codex-agent", model: "synthetic-codex", kind: "custom" },
      }),
    });

    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.getByText("Change required")).toHaveAttribute("data-state", "failed");
    expect(coach.getByRole("alert")).toHaveTextContent("Codex agent isn’t supported on Windows");
    expect(coach.getByRole("alert")).toHaveTextContent(
      "Choose Claude subscription or an API-key provider; your data stays.",
    );

    await user.click(coach.getByRole("combobox", { name: /Provider/u }));
    await user.click(await screen.findByRole("option", { name: "Anthropic" }));

    await screen.findByText("Coach settings saved.");

    expect(subject.applyLlmSelection).toHaveBeenCalledWith({
      catalogRevision: 7,
      provider: "anthropic",
      model: "synthetic-model",
      endpoint: { mode: "automatic" },
    });
    expect(subject.deleteCredential).not.toHaveBeenCalled();
    expect(coach.getByText("Active")).toHaveAttribute("data-state", "active");
    expect(coach.queryByText("Change required")).toBeNull();
  });

  it("marks the route not configured when no provider is active", async () => {
    await renderSettings({ llm: () => ({ ...llmConfiguration(), active: null }) });

    const coach = within(screen.getByRole("region", { name: "Coach" }));
    expect(coach.getByText("Not configured")).toBeInTheDocument();
    expect(coach.getByText("Not active")).toHaveAttribute("data-state", "failed");
    expect(
      coach.getByText("Active coach settings are unavailable or not configured."),
    ).toBeInTheDocument();
  });

  it("stacks the provider label title above its active-route detail", async () => {
    await renderSettings();

    expect(screen.getByRole("combobox", { name: /Provider/u })).toHaveTextContent("Anthropic");
    const label = document.querySelector<HTMLElement>("#coach-provider-label");
    expect(label).not.toBeNull();
    expect(label).toHaveClass("settings-label", "flex", "min-w-0", "flex-1", "flex-col");
    expect(label?.querySelector(".settings-row-title")?.textContent).toBe("Provider");
    expect(label?.querySelector(".settings-row-detail")?.textContent).toMatch(
      /^Currently active: /u,
    );
  });
});

describe("application section", () => {
  it("does not offer desktop release notes", async () => {
    await renderSettings();

    const application = within(screen.getByRole("region", { name: "Application" }));
    expect(application.queryByText("What’s new")).toBeNull();
    expect(application.queryByRole("button", { name: "What’s new" })).toBeNull();
  });

  it("runs the update action the state calls for", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings({
      updateState: { status: "downloaded", version: "1998.7.7" },
    });
    await act(async () => {
      await subject.startUpdate();
    });

    const action = await screen.findByRole("button", {
      name: "Restart to update to version 1998.7.7",
    });
    await user.click(action);

    await waitFor(() => {
      expect(subject.restartToUpdate).toHaveBeenCalledTimes(1);
    });
    expect(subject.checkForUpdates).not.toHaveBeenCalled();
  });

  it.each([
    ["download", "Update download timed out. Quit and reopen Enduragent to try again."],
    ["check", "Updates could not start. Quit and reopen Enduragent to try again."],
  ] as const)(
    "explains %s recovery without offering an inert update retry",
    async (stage, announcement) => {
      const subject = await renderSettings({
        updateState: { status: "restart-required", stage },
      });
      await act(async () => {
        await subject.startUpdate();
      });

      const application = within(screen.getByRole("region", { name: "Application" }));
      expect(application.getByRole("status")).toHaveTextContent(announcement);
      expect(application.queryByRole("button", { name: /update/u })).toBeNull();
      expect(subject.checkForUpdates).not.toHaveBeenCalled();
      expect(subject.restartToUpdate).not.toHaveBeenCalled();
    },
  );

  it("renders connecting, live progress, and preparing states with accessible progressbars and calm announcements", async () => {
    const connecting = await renderSettings({
      updateState: { status: "downloading", version: "1998.7.7" },
    });
    await act(async () => {
      await connecting.startUpdate();
    });

    const connectingSection = within(screen.getByRole("region", { name: "Application" }));
    const connectingButton = connectingSection.getByRole("button", {
      name: "Downloading update 1998.7.7",
    });
    expect(connectingButton).toBeDisabled();
    expect(connectingButton).toHaveTextContent("Downloading…");
    const connectingBar = connectingSection.getByRole("progressbar", {
      name: "Downloading update 1998.7.7",
    });
    expect(connectingBar).not.toHaveAttribute("aria-valuenow");
    expect(connectingBar).toHaveAttribute("aria-valuetext", "Downloading update 1998.7.7");
    expect(connectingSection.getByRole("status")).toHaveTextContent("Downloading update 1998.7.7");

    act(() => {
      connecting.publishUpdate({
        status: "downloading",
        version: "1998.7.7",
        progress: {
          percent: 42,
          transferredBytes: Math.round(14.2 * 1_048_576),
          totalBytes: Math.round(33.8 * 1_048_576),
          bytesPerSecond: Math.round(4.8 * 1_048_576),
        },
      });
    });

    const activeSection = within(screen.getByRole("region", { name: "Application" }));
    expect(
      activeSection.getByText("Downloading update 1998.7.7 — 42% (14.2 / 33.8 MB · 4.8 MB/s)"),
    ).toBeInTheDocument();
    const activeBar = activeSection.getByRole("progressbar", {
      name: "Downloading update 1998.7.7",
    });
    expect(activeBar).toHaveAttribute("aria-valuemin", "0");
    expect(activeBar).toHaveAttribute("aria-valuemax", "100");
    expect(activeBar).toHaveAttribute("aria-valuenow", "42");
    expect(activeBar).toHaveAttribute(
      "aria-valuetext",
      "Downloading update 1998.7.7 — 42% (14.2 / 33.8 MB · 4.8 MB/s)",
    );
    expect(activeSection.getByRole("status")).toHaveTextContent(
      "Downloading update 1998.7.7 — 25%",
    );

    act(() => {
      connecting.publishUpdate({
        status: "downloading",
        version: "1998.7.7",
        progress: {
          percent: 45,
          transferredBytes: Math.round(15.2 * 1_048_576),
          totalBytes: Math.round(33.8 * 1_048_576),
          bytesPerSecond: Math.round(5.1 * 1_048_576),
        },
      });
    });

    expect(activeSection.getByRole("status")).toHaveTextContent(
      "Downloading update 1998.7.7 — 25%",
    );

    act(() => {
      connecting.publishUpdate({ status: "preparing", version: "1998.7.7" });
    });

    const preparingSection = within(screen.getByRole("region", { name: "Application" }));
    const preparingButton = preparingSection.getByRole("button", {
      name: "Preparing update 1998.7.7…",
    });
    expect(preparingButton).toBeDisabled();
    expect(preparingButton).toHaveTextContent("Preparing…");
    expect(preparingSection.queryByRole("button", { name: "Check for updates" })).toBeNull();
    const preparingBar = preparingSection.getByRole("progressbar", {
      name: "Preparing update 1998.7.7…",
    });
    expect(preparingBar).not.toHaveAttribute("aria-valuenow");
    expect(preparingBar).toHaveAttribute("aria-valuetext", "Preparing update 1998.7.7…");
    expect(preparingSection.getByRole("status")).toHaveTextContent("Preparing update 1998.7.7…");

    act(() => {
      connecting.publishUpdate({ status: "downloaded", version: "1998.7.7" });
    });

    expect(preparingSection.queryByRole("progressbar")).toBeNull();
    expect(
      preparingSection.getByRole("button", { name: "Restart to update to version 1998.7.7" }),
    ).toBeEnabled();
  });
});

describe("spending", () => {
  it("switches the daily cap to Stop and back to Warn, keeping the saved amount", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();
    act(() => {
      subject.spendController.start();
    });
    const group = await screen.findByRole("group", { name: "When today’s cap is reached" });
    const warn = within(group).getByRole("button", { name: "Warn" });
    const stop = within(group).getByRole("button", { name: "Stop" });
    await waitFor(() => {
      expect(stop).toBeEnabled();
    });
    expect(warn).toHaveAttribute("aria-pressed", "true");
    expect(stop).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText("Warn: the coach keeps answering and Chat shows a notice."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The cap is checked when a message starts, so one long reply can still go over it.",
      ),
    ).toBeInTheDocument();

    await user.click(stop);

    await waitFor(() => {
      expect(stop).toHaveAttribute("aria-pressed", "true");
    });
    expect(warn).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText(
        "Stop: the coach doesn’t answer new messages until tomorrow or until you raise the cap. A message you send in this app waits and goes out then.",
      ),
    ).toBeInTheDocument();

    await user.click(warn);

    await waitFor(() => {
      expect(warn).toHaveAttribute("aria-pressed", "true");
    });
    expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toEqual([
      { method: "setDailySpendCap", params: { dailyCapUsd: 0.5, mode: "enforce" } },
      { method: "setDailySpendCap", params: { dailyCapUsd: 0.5, mode: "warn" } },
    ]);
  });

  it("publishes the Stop banner when an enforced cap is reached", async () => {
    const subject = await renderSettings({
      spend: async () => spendSummary({ capMode: "enforce" }),
    });
    act(() => {
      subject.spendController.start();
    });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.spend.warning).toBe(
        "You’ve reached today’s $0.50 spend cap. New messages wait until tomorrow, or raise the cap or switch to Warn in Settings › Spending.",
      );
    });
    expect(
      within(screen.getByRole("group", { name: "When today’s cap is reached" })).getByRole(
        "button",
        { name: "Stop" },
      ),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("publishes the cap warning and saves a valid cap when the input loses focus", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();
    act(() => {
      subject.spendController.start();
    });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.spend.summary).not.toBeNull();
    });

    expect(useEnduragentStore.getState().settings.spend.warning).toBe(
      "You’ve reached today’s $0.50 spend cap. You can keep chatting; this is a warning, not a block.",
    );
    expect(screen.getByText("$0.60+ / $0.50")).toBeInTheDocument();
    expect(screen.getByText("Today · Jul 6")).toBeInTheDocument();

    const cap = screen.getByLabelText("Daily cap (USD)");
    await user.clear(cap);
    await user.type(cap, "0.75");
    expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save cap" })).toBeNull();
    await user.tab();

    await waitFor(() => {
      expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toEqual([
        { method: "setDailySpendCap", params: { dailyCapUsd: 0.75 } },
      ]);
    });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.spend.warning).toBeNull();
    });
  });

  it("commits on Enter but ignores composing Enter and invalid intermediate text", async () => {
    const user = userEvent.setup();
    const subject = await renderSettings();
    act(() => {
      subject.spendController.start();
    });
    const cap = await screen.findByLabelText("Daily cap (USD)");

    await user.clear(cap);
    fireEvent.keyDown(cap, { key: "Enter", isComposing: true });
    expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toHaveLength(0);
    fireEvent.keyDown(cap, { key: "Enter" });
    expect(screen.getByText("Enter a daily cap greater than $0.")).toBeInTheDocument();
    expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toHaveLength(0);

    await user.type(cap, "0.1234567890123456");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toEqual([
        {
          method: "setDailySpendCap",
          params: { dailyCapUsd: 0.1234567890123456 },
        },
      ]);
    });
  });

  it("keeps the input editable while saving and offers Retry only after a failed save", async () => {
    const user = userEvent.setup();
    const first = deferred<SpendSummary>();
    let authority = 0.5;
    let writes = 0;
    const subject = await renderSettings({
      spend: async () => spendSummary({ dailyCapUsd: authority }),
      setSpendCap: async (value) => {
        writes += 1;
        if (writes === 1) return first.promise;
        authority = value;
        return spendSummary({ dailyCapUsd: value, capStatus: "unknown" });
      },
    });
    act(() => {
      subject.spendController.start();
    });
    const cap = await screen.findByLabelText("Daily cap (USD)");
    await user.clear(cap);
    await user.type(cap, "0.75");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Saving…")).toBeInTheDocument();
    expect(cap).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    first.reject(new Error("unavailable"));
    expect(await screen.findByText("The daily cap could not be saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(subject.calls.filter((call) => call.method === "getSpendSummary")).toHaveLength(2);
      expect(subject.calls.filter((call) => call.method === "setDailySpendCap")).toHaveLength(2);
    });
  });

  it("keeps an uncommitted cap edit byte-for-byte across authoritative refreshes", async () => {
    const user = userEvent.setup();
    const pending = [
      spendSummary(),
      spendSummary({ knownSpendUsd: 0.2 }),
      spendSummary({ dailyCapUsd: 0.75 }),
      spendSummary({ dailyCapUsd: 0.5 }),
    ];
    const subject = await renderSettings({
      spend: async () => pending.shift() ?? spendSummary(),
    });
    act(() => {
      subject.spendController.start();
    });
    await waitFor(() => {
      expect(useEnduragentStore.getState().settings.spend.summary).not.toBeNull();
    });

    const cap = screen.getByLabelText("Daily cap (USD)") as HTMLInputElement;
    expect(cap.value).toBe("0.5");
    await user.clear(cap);
    await user.type(cap, "0.7500");
    const draft = cap.value;
    expect(Number(draft)).toBe(0.75);

    await act(async () => {
      await subject.spendController.refresh();
    });
    expect(useEnduragentStore.getState().settings.spend.summary?.knownSpendUsd).toBe(0.2);
    expect(cap.value).toBe(draft);

    await act(async () => {
      await subject.spendController.refresh();
    });
    expect(useEnduragentStore.getState().settings.spend.summary?.dailyCapUsd).toBe(0.75);
    expect(cap.value).toBe(draft);

    await act(async () => {
      await subject.spendController.refresh();
    });
    expect(useEnduragentStore.getState().settings.spend.summary?.dailyCapUsd).toBe(0.5);
    expect(cap.value).toBe(draft);
  });
});

it("renders Language above Units with Automatic and registry endonyms", async () => {
  await renderSettings();
  act(() =>
    useEnduragentStore.getState().patchSettings({ language: { status: "ready", value: null } }),
  );
  const preferences = screen.getByRole("region", { name: "Preferences" });
  expect(within(preferences).getByText(/^Automatic follows your macOS language/)).toBeVisible();
  expect(
    [...preferences.querySelectorAll(".settings-row-title")].map((row) => row.textContent),
  ).toEqual(["Language", "Units", "Appearance"]);
  const select = screen.getByRole("combobox", { name: "Language" });
  expect(select).toHaveTextContent("Automatic");
  await userEvent.click(select);
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    "Automatic",
    ...LANGUAGE_OPTIONS.map(({ endonym }) => endonym),
  ]);
  await userEvent.click(screen.getByRole("option", { name: "Français" }));
  const port = useEnduragentStore.getState().settingsPorts?.language;
  expect(port?.set).toHaveBeenCalledWith("fr");
  expect(select).toHaveTextContent("Automatic");
  act(() =>
    useEnduragentStore.getState().patchSettings({ language: { status: "ready", value: "fr" } }),
  );
  expect(select).toHaveTextContent("Français");
  await userEvent.click(select);
  await userEvent.click(await screen.findByRole("option", { name: "Automatique" }));
  expect(port?.set).toHaveBeenLastCalledWith(null);
});

it("disables Language while loading, saving, or unbound and preserves unavailable selections", async () => {
  await renderSettings();
  const select = screen.getByRole("combobox", { name: "Language" });
  expect(select).toBeDisabled();
  act(() =>
    useEnduragentStore.getState().patchSettings({ language: { status: "saving", value: "ja" } }),
  );
  expect(select).toBeDisabled();
  expect(select).toHaveTextContent("日本語");
  act(() =>
    useEnduragentStore
      .getState()
      .patchSettings({ language: { status: "unavailable", value: "ja" } }),
  );
  expect(select).toBeEnabled();
  expect(select).toHaveTextContent("日本語");
  act(() => useEnduragentStore.getState().bindSettingsPorts(null));
  expect(select).toBeDisabled();
});

describe("catalog preferences", () => {
  it.each([
    { value: "it", languages: ["en"], tag: "it" },
    { value: null, languages: ["en"], tag: "en" },
    { value: null, languages: ["it-IT"], tag: "it" },
  ] satisfies { value: LanguageTag | null; languages: string[]; tag: LanguageTag }[])(
    "renders $tag preferences with saved $value and OS $languages",
    async ({ value, languages, tag }) => {
      vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
      useEnduragentStore.getState().patchSettings({ language: { status: "ready", value } });
      await renderSettings();
      const { say } = await createPhrasebook({ tag, locale: describeLanguage(tag).defaultLocale });
      const preferences = within(screen.getByRole("region", { name: say("settings.preferences") }));
      expect(preferences.getByText(say("settings.language.title"))).toBeVisible();
      expect(preferences.getByText(say("settings.units.title"))).toBeVisible();
      expect(preferences.getByText(say("settings.appearance.title"))).toBeVisible();
      expect(preferences.getByRole("button", { name: say("settings.units.metric") })).toBeVisible();
      expect(
        preferences.getByRole("button", { name: say("settings.appearance.dark") }),
      ).toBeVisible();
      expect(preferences.getByRole("combobox")).toHaveTextContent(
        value === null ? say("common.automatic") : describeLanguage(value).endonym,
      );
      expect(useEnduragentStore.getState().settings.language.value).toBe(value);
      expect(useEnduragentStore.getState().settingsPorts?.language.set).not.toHaveBeenCalled();
    },
  );
});

describe("first launch language", () => {
  const NO_AI_ONBOARDING = {
    ...READY_ONBOARDING,
    open: true,
    readiness: { provider: false, trainingData: false },
  };
  const ready = (value: LanguageTag | null): LanguagePreferenceViewState => ({
    status: "ready",
    value,
  });

  it.each([
    { setup: "missing", language: ready(null), languages: ["uk"], shell: "language", card: false },
    { setup: "missing", language: ready(null), languages: ["it"], shell: "app", card: true },
    { setup: "missing", language: ready(null), languages: ["it-IT"], shell: "app", card: true },
    { setup: "missing", language: ready("ja"), languages: ["uk"], shell: "app", card: true },
    { setup: "ready", language: ready(null), languages: ["uk"], shell: "language", card: false },
    { setup: "ready", language: ready("ja"), languages: ["uk"], shell: "app", card: false },
    { setup: "checking", language: ready(null), languages: ["uk"], shell: "language", card: false },
    {
      setup: "checking",
      language: { status: "loading", value: null },
      languages: ["uk"],
      shell: "unknown",
      card: false,
    },
  ] satisfies {
    setup: "missing" | "ready" | "checking";
    language: LanguagePreferenceViewState;
    languages: string[];
    shell: string;
    card: boolean;
  }[])(
    "shows $shell with setup $setup, language $language.status $language.value, OS $languages",
    async ({ setup, language, languages, shell, card }) => {
      vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
      useEnduragentStore.setState({
        activeView: "chat",
        onboarding:
          setup === "checking"
            ? CLOSED_ONBOARDING
            : setup === "missing"
              ? NO_AI_ONBOARDING
              : READY_ONBOARDING,
      });
      useEnduragentStore.getState().patchSettings({ language });
      harness = createHarness();
      await render(<Shell onReady={() => {}} />);
      expect(document.querySelector("[data-shell]")).toHaveAttribute("data-shell", shell);
      if (shell === "language") {
        expect(await screen.findByRole("heading", { name: "Choose your language" })).toBeVisible();
        expect(screen.getByRole("combobox")).toHaveTextContent("English");
        expect(screen.getAllByRole("button")).toHaveLength(1);
        expect(screen.queryByText("Automatic")).toBeNull();
      } else {
        expect(screen.queryByRole("heading", { name: "Choose your language" })).toBeNull();
      }
      expect(document.querySelector('[data-coach-card="setup"]') !== null).toBe(card);
      expect(useEnduragentStore.getState().settingsPorts?.language.set).not.toHaveBeenCalled();
      expect(useEnduragentStore.getState().settings.language.value).toBe(language.value);
    },
  );

  it.each(["ja", "it"] satisfies LanguageTag[])(
    "previews and saves %s before showing setup",
    async (tag) => {
      vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk"]);
      useEnduragentStore.setState({ activeView: "chat", onboarding: NO_AI_ONBOARDING });
      useEnduragentStore.getState().patchSettings({ language: { status: "ready", value: null } });
      harness = createHarness();
      const port = useEnduragentStore.getState().settingsPorts?.language;
      if (port === undefined) throw new Error("Language port missing");
      const saved = deferred<void>();
      vi.mocked(port.set).mockImplementation((value) => {
        useEnduragentStore
          .getState()
          .patchSettings({ language: { status: "saving", value: null } });
        void saved.promise.then(() => {
          useEnduragentStore.getState().patchSettings({ language: { status: "ready", value } });
        });
      });
      await render(<App onReady={() => {}} />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("combobox", { name: "Language" }));
      expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(
        LANGUAGE_OPTIONS.map(({ endonym }) => endonym),
      );
      await user.click(screen.getByRole("option", { name: describeLanguage(tag).endonym }));
      const { say } = await createPhrasebook({ tag, locale: describeLanguage(tag).defaultLocale });
      expect(
        await screen.findByRole("heading", { name: say("language.chooseTitle") }),
      ).toBeVisible();
      expect(port.set).not.toHaveBeenCalled();
      const button = screen.getByRole("button", { name: say("language.continue") });
      await user.click(button);
      expect(port.set).toHaveBeenCalledExactlyOnceWith(tag);
      expect(button).toBeDisabled();
      expect(screen.getByRole("combobox")).toBeDisabled();
      expect(document.querySelector("[data-shell]")).toHaveAttribute("data-shell", "language");
      await act(async () => saved.resolve());
      await waitFor(() =>
        expect(document.querySelector("[data-shell]")).toHaveAttribute("data-shell", "app"),
      );
      expect(document.querySelector('[data-coach-card="setup"]')).toBeVisible();
      expect(useEnduragentStore.getState().settings.language.value).toBe(tag);
      expect(document.documentElement.lang).toBe(tag);
    },
  );

  it("updates the document language as the saved preference changes", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["it-IT"]);
    useEnduragentStore.getState().patchSettings({ language: { status: "loading", value: null } });
    await render(<App onReady={() => {}} />);
    expect(document.documentElement.lang).toBe("it");
    act(() =>
      useEnduragentStore.getState().patchSettings({ language: { status: "ready", value: "ja" } }),
    );
    expect(document.documentElement.lang).toBe("ja");
    act(() =>
      useEnduragentStore.getState().patchSettings({ language: { status: "ready", value: null } }),
    );
    expect(document.documentElement.lang).toBe("it");
  });
});

describe("settings catalog", () => {
  it("renders settings and accessible labels from an injected Italian catalog", async () => {
    useEnduragentStore.setState((state) => ({
      settings: { ...state.settings, language: { status: "ready", value: "it" } },
    }));
    await renderWithCatalog(<SettingsView />, {
      settings: {
        title: "Impostazioni di prova",
        coach: { title: "Allenatore di prova", loading: "Caricamento allenatore di prova…" },
        conversation: {
          title: "Conversazioni di prova",
          ariaLabel: "Conversazioni e orari di prova",
        },
        application: { title: "Applicazione di prova" },
        palette: { app: "Tavolozza di prova" },
        spend: { title: "Spesa di prova", cap: { aria: "Limite giornaliero di prova" } },
      },
    });
    expect(useEnduragentStore.getState().settings.language.value).toBe("it");
    expect(screen.getByRole("heading", { name: "Impostazioni di prova" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Allenatore di prova" })).toBeVisible();
    expect(screen.getByText("Caricamento allenatore di prova…")).toBeVisible();
    expect(screen.getByRole("region", { name: "Conversazioni e orari di prova" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Applicazione di prova" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Tavolozza di prova" })).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "Limite giornaliero di prova" })).toBeVisible();
  });
});
