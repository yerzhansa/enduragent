import { flushSync } from "react-dom";
import { refreshOpenCalendarPage, startCalendarPages } from "./page-wiring";
import { startCoachChat } from "./coach-chat/wiring";
import { createConversationHistoryController } from "./settings/conversation-history-controller";
import { createDesktopCoachClientProvider } from "./coach-client";
import { createFirstSyncController } from "./first-sync";
import { createIntervalsSignInHealth } from "./intervals-sign-in-health";
import { createFirstSyncViewAdapter } from "./state/adapters/first-sync";
import { createOnboardingViewAdapter } from "./state/adapters/onboarding";
import { createRideImportAdapter } from "./state/adapters/ride-import";
import {
  createAthleteSettingsAdapter,
  createConversationSettingsAdapter,
  createCoachSettingsAdapter,
  createCredentialSettingsAdapter,
} from "./state/adapters/settings";
import { createSpendSettingsAdapter } from "./state/adapters/spend";
import { createTelegramSettingsAdapter } from "./state/adapters/telegram";
import { createManualSyncViewAdapter } from "./state/adapters/sync";
import { createTrainingViewAdapter } from "./state/adapters/training";
import { createUpdateSettingsAdapter } from "./state/adapters/update";
import { credentialDrafts } from "./state/credential-drafts";
import { restoreManualSyncFocus } from "./state/manual-sync-focus";
import { useEnduragentStore } from "./state/store";
import {
  intervalsConnectedNow,
  onboardingCredentialMutationsBlocked,
  setupSurfaceOnScreen,
} from "./state/onboarding-slice";
import { createClientOnboardingBridge } from "./onboarding/client-bridge";
import { createOnboardingCompletionController } from "./onboarding/completion";
import {
  createOnboardingController,
  onboardingCredentialMutationActive,
} from "./onboarding/controller";
import { toOnboardingCompletion } from "./onboarding/machine";
import { rendererPlatformProjection } from "./platform-copy";
import { createTrainingContextController } from "./training-context/controller";
import { createManualSyncController } from "./training-context/manual-sync";
import { createTrainingSyncCoordinator } from "./training-sync";
import { createSpendMeterController } from "./spend-meter/controller";
import { createDesktopUpdateController } from "./update/controller";
import { createProviderModelSettingsController } from "./settings/provider-model-controller";
import { createSettingsPanes } from "./settings/panes";
import { createLanguageSettingsController } from "./settings/language-controller";
import { createAthleteSettingsController } from "./settings/athlete-controller";
import { createSessionSettingsController } from "./settings/session-controller";
import { createTelegramSettingsController } from "./settings/telegram-controller";
import {
  credentialChangesBlocked,
  createCredentialSettingsController,
} from "./settings/credential-controller";
import { credentialSettingsBridge } from "./settings/credential-bridge";
import { createRideImportController, subscribeToDroppedRideImports } from "./ride-import";
import { createTrainingExportController } from "./training-export/controller";
import { settleInitialSetupStatus } from "./initial-setup-status";
import { createPlanController } from "./plan/controller";
import { subscribePlanLibraryRefresh } from "./plan/library-refresh";
import { tapUsageEvents } from "./usage-events/rpc-tap";
import { tapTelegramUsageEvents } from "./usage-events/telegram-tap";
import { appStateReads, followAppState } from "./usage-events/followers/app-state";
import { startUsageEvents } from "./usage-events/wiring";
import { startFreeCoach } from "./free-coach/wiring";
import { landFocus, moveFocus } from "./ui/focus-landing";

export type Disposer = () => void;

function focusComposer(): void {
  const composer = document.querySelector("#message");
  if (composer instanceof HTMLTextAreaElement) moveFocus(composer);
}

export function bootRenderer(): Disposer {
  const store = useEnduragentStore;
  const platform = rendererPlatformProjection(window.enduragentAuth.platform);
  store.getState().setOnboardingStartupSettled(false);
  const onLifecycle = (event: WindowEventMap["enduragent-lifecycle"]): void => {
    document.documentElement.dataset.rpc = event.detail.status;
    if (event.detail.status !== "ready") return;
    void languageSettingsController.refresh();
    if (store.getState().onboarding.loadUnavailable) void onboarding.refresh();
    chat.start();
  };
  window.addEventListener("enduragent-lifecycle", onLifecycle);
  const onVisibility = (): void =>
    store.getState().calendarCleanupActions?.windowShown(document.visibilityState === "visible");
  window.addEventListener("visibilitychange", onVisibility);

  const updateAdapter = createUpdateSettingsAdapter({
    publish: (next) => store.getState().patchSettings({ update: next }),
  });
  const desktopUpdateController = createDesktopUpdateController({
    bridge: window.enduragentAuth,
    view: updateAdapter.view,
  });
  void desktopUpdateController.start();

  const usageEvents = startUsageEvents(store, window.enduragentAuth);
  const disposeFreeCoach = startFreeCoach(store, window.enduragentAuth, usageEvents.controller);
  const coachClients = createDesktopCoachClientProvider();
  const stopAppState = followAppState(
    store,
    usageEvents.controller,
    appStateReads(coachClients, window.enduragentAuth),
  );
  const signInHealth = createIntervalsSignInHealth(
    tapUsageEvents(coachClients, usageEvents.controller, usageEvents.observers),
    store,
  );
  const clients = signInHealth.clients;
  const trainingExportController = createTrainingExportController({
    transport: window.enduragentAuth,
    view: { render: (next) => store.getState().setTrainingExport(next) },
  });
  store.getState().bindTrainingExportActions(trainingExportController);
  const trainingAdapter = createTrainingViewAdapter({
    readUnits: () => store.getState().settings.units,
    publish: (next) => store.getState().setTraining(next),
    publishUnits: (units) => store.getState().patchSettings({ units }),
  });
  const trainingContextController = createTrainingContextController({
    clients,
    view: trainingAdapter.view,
  });
  const languageSettingsController = createLanguageSettingsController({
    clients,
    view: { render: (language) => store.getState().patchSettings({ language }) },
  });
  const planController = createPlanController({
    listPlans: async () => (await clients.getClient()).call("plan.list", {}),
    renderLibrary: (next) => store.getState().setPlanLibrary(next),
    read: () => window.enduragentAuth.getPlanningReadModel(),
    render: (next) => store.getState().setPlanSurface(next),
  });
  const trainingSyncCoordinator = createTrainingSyncCoordinator({
    clients,
    refreshTrainingContext: async () => {
      await Promise.all([trainingContextController.refresh(), planController.refresh()]);
      refreshOpenCalendarPage(store);
    },
    intervalsSignInSaved: () =>
      store.getState().onboarding.wizard.credentialStatus["intervals-icu"] === "configured",
  });
  const disposeSignInHealth = signInHealth.follow(trainingSyncCoordinator, window);
  const syncAdapter = createManualSyncViewAdapter({
    publish: (next) =>
      flushSync(() => {
        store.getState().setSync(next);
      }),
    restoreFocus: restoreManualSyncFocus,
  });
  const manualSyncController = createManualSyncController({
    coordinator: trainingSyncCoordinator,
    view: syncAdapter.view,
  });
  store.getState().bindSyncActions({
    request: (kind) => void manualSyncController.activate(kind),
    refreshQuietly: () => void trainingSyncCoordinator.request({ quiet: true }),
  });
  const spendAdapter = createSpendSettingsAdapter({
    publish: (next) => store.getState().patchSettings({ spend: next }),
  });
  const spendController = createSpendMeterController({ clients, view: spendAdapter.view });
  const chat = startCoachChat({
    store,
    clients,
    refreshTraining: async () => {
      await Promise.all([trainingContextController.refresh(), planController.refresh()]);
    },
    refreshPlan: () => planController.refresh(true),
    refreshSpend: () => spendController.refresh(),
    usageEvents: usageEvents.controller,
  });
  let erasesEverything = false;
  const conversationHistory = createConversationHistoryController({
    read: () => window.enduragentAuth.getConversationHistory(),
    erase: (scope) => {
      erasesEverything = scope === "everything";
      return window.enduragentAuth.deleteConversationHistory(scope);
    },
    afterErase: async () => {
      if (erasesEverything) store.getState().forgetCoachSetupReceipts();
      await planController.refresh(true);
    },
    publish: (next) => store.getState().setConversationHistory(next),
    shown: () => store.getState().activeView === "settings",
  });
  store.getState().bindConversationHistoryActions(conversationHistory);
  const disposeHistoryRefresh = store.subscribe((state, previousState) => {
    if (state.activeView === "settings" && previousState.activeView !== "settings") {
      conversationHistory.refresh();
    }
  });
  store.getState().bindPlanLibraryActions({
    refresh: () => planController.refresh(true),
    changeInChat: () => {
      chat.openPlanChange();
      requestAnimationFrame(focusComposer);
    },
  });
  const disposePlanLibraryRefresh = subscribePlanLibraryRefresh(planController);
  const disposeCalendar = startCalendarPages(store, clients);
  const firstSyncController = createFirstSyncController({
    coordinator: trainingSyncCoordinator,
    focusComposer: () => {
      if (document.activeElement === null || document.activeElement === document.body) {
        focusComposer();
      }
    },
    render: createFirstSyncViewAdapter({
      publish: (next) => store.getState().setFirstSync(next),
    }).render,
  });
  const onboardingBridge = createClientOnboardingBridge(clients, signInHealth);

  const rideImports = createRideImportController(onboardingBridge);
  const rideImportAdapter = createRideImportAdapter({
    imports: rideImports,
    publish: (next) => store.getState().setRideImport(next),
    onSucceeded: () => {
      void trainingContextController.refresh();
    },
  });
  store.getState().bindRideImportActions(rideImportAdapter.port);
  const onboardingCompletion = createOnboardingCompletionController({
    storage: () => window.localStorage,
    onComplete: (completion) => void firstSyncController.start(completion),
  });
  const onboardingAdapter = createOnboardingViewAdapter({
    publish: (next) => store.getState().setOnboarding(next),
  });
  const onboarding = createOnboardingController({
    bridge: onboardingBridge,
    credentials: credentialDrafts,
    view: onboardingAdapter.view,
    rideImports,
    onRideImportPresentationChange: (presenting) =>
      store.getState().setRideImportSuppressed(presenting),
    onActiveSelectionChanged: () => settingsPanes.reloadAfterSetup(),
    ownsDroppedImportFiles: () => setupSurfaceOnScreen(store.getState()),
    credentialMutationsBlocked: () => onboardingCredentialMutationsBlocked(store.getState()),
    codexAgentSupported: platform.capabilities.codexAgent,
  });
  store.getState().bindOnboardingActions(onboarding);
  const disposeFirstSyncStart = store.subscribe((state, previousState) => {
    if (!intervalsConnectedNow(previousState.onboarding, state.onboarding)) return;
    onboardingCompletion.complete(toOnboardingCompletion(state.onboarding.wizard));
  });
  const openSetupFromSettings = (): void => {
    const heading = document.querySelector<HTMLElement>("#setup-panel-title-settings");
    heading?.scrollIntoView({ block: "start" });
    landFocus(heading);
  };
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
  const sessionSettingsController = createSessionSettingsController({
    clients,
    beginMutation: () => store.getState().beginSettingsMutation("session"),
    view: conversationAdapter.view,
  });
  const refreshOnboardingCredentials = async (moveFocus = true): Promise<void> => {
    await onboarding.refresh(moveFocus);
    if (store.getState().onboarding.loadUnavailable) throw new TypeError();
  };
  const credentialSettingsController = createCredentialSettingsController({
    clients,
    ...credentialSettingsBridge(window.enduragentAuth),
    openSetup: openSetupFromSettings,
    onDeleted: refreshOnboardingCredentials,
    onReconciled: refreshOnboardingCredentials,
    credentialMutationsBlocked: () =>
      onboardingCredentialMutationActive(store.getState().onboarding),
    beginMutation: () => store.getState().beginSettingsMutation("credential"),
    view: credentialAdapter.view,
  });
  const athleteSettingsController = createAthleteSettingsController({
    clients,
    openSetup: openSetupFromSettings,
    beginMutation: () => store.getState().beginSettingsMutation("athlete"),
    view: athleteAdapter.view,
  });
  const providerModelSettingsController = createProviderModelSettingsController({
    load: () => window.enduragentAuth.llmConfiguration(),
    apply: (selection) => window.enduragentAuth.applyLlmSelection(selection),
    onSaved: () => {
      void onboarding.refresh(false);
    },
    openSetup: openSetupFromSettings,
    beginMutation: () => store.getState().beginSettingsMutation("provider-model"),
    codexAgentSupported: platform.capabilities.codexAgent,
    view: coachAdapter.view,
  });
  const telegramSettingsController = createTelegramSettingsController({
    bridge: tapTelegramUsageEvents(
      {
        status: () => window.enduragentAuth.telegramStatus(),
        pasteTokenFromClipboard: () => window.enduragentAuth.pasteTelegramTokenFromClipboard(),
        enable: () => window.enduragentAuth.enableTelegram(),
        disable: () => window.enduragentAuth.disableTelegram(),
        remove: () => window.enduragentAuth.removeTelegram(),
        reconcile: () => window.enduragentAuth.reconcileTelegram(),
        removeWebhook: () => window.enduragentAuth.removeTelegramWebhook(),
        beginPairing: () => window.enduragentAuth.beginTelegramPairing(),
        cancelPairing: () => window.enduragentAuth.cancelTelegramPairing(),
        acknowledgeGapWarning: () => window.enduragentAuth.acknowledgeTelegramGapWarning(),
        listAllowedSenders: () => window.enduragentAuth.listTelegramAllowedSenders(),
        addAllowedSender: (senderId) =>
          window.enduragentAuth.addTelegramAllowedSender({ senderId }),
        removeAllowedSender: (senderId) =>
          window.enduragentAuth.removeTelegramAllowedSender({ senderId }),
      },
      usageEvents.controller,
    ),
    beginMutation: () => store.getState().beginSettingsMutation("telegram"),
    credentialMutationsBlocked: () =>
      credentialChangesBlocked(store.getState().settings.credentials, false),
    view: telegramAdapter.view,
  });
  const settingsPanes = createSettingsPanes({
    coach: providerModelSettingsController,
    credentials: credentialSettingsController,
    others: [athleteSettingsController, sessionSettingsController],
    onActivate: () => {
      void languageSettingsController.refresh();
      onboarding.refreshSignInStatus();
    },
  });
  store.getState().bindSettingsPorts({
    panes: settingsPanes,
    coach: coachAdapter.port,
    credentials: credentialAdapter.port,
    athlete: athleteAdapter.port,
    conversation: conversationAdapter.port,
    telegram: telegramAdapter.port,
    spend: spendAdapter.port,
    update: updateAdapter.port,
    language: { set: (value) => void languageSettingsController.set(value) },
    units: {
      set: (value) => void trainingContextController.setUnitsPreference(value),
    },
    openSetup: openSetupFromSettings,
  });
  const disposeDroppedRideImports = subscribeToDroppedRideImports({
    subscribe: onboardingBridge.onDroppedImportFiles,
    onboarding,
    resident: {
      importDroppedFiles: (paths) => void rideImports.importPaths("resident", paths),
    },
  });
  const disposeDroppedChatAttachments = window.enduragentAuth.onDroppedChatAttachments((event) =>
    chat.dropped(event),
  );

  void languageSettingsController.start();
  void trainingContextController.start();
  void planController.start();
  spendController.start();
  void telegramSettingsController.activate();
  chat.start();
  settleInitialSetupStatus({
    captureGeneration: () =>
      window.enduragentAuth.getDaemonConnection().then((connection) => connection.generation),
    open: () => onboarding.open(),
    markSettled: () => store.getState().setOnboardingStartupSettled(true),
    reportSettled: (generation) => window.enduragentAuth.initialSetupStatusSettled({ generation }),
    reportFailure: () => console.error("desktop-initial-setup-settled-report-failure"),
  });
  void clients.getClient().then(
    () => {
      document.documentElement.dataset.rpc = "connected";
    },
    () => {
      document.documentElement.dataset.rpc = "failed";
    },
  );

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    store.getState().bindSettingsPorts(null);
    store.getState().bindSyncActions(null);
    store.getState().bindRideImportActions(null);
    store.getState().bindTrainingExportActions(null);
    store.getState().bindOnboardingActions(null);
    stopAppState();
    usageEvents.dispose();
    disposeFreeCoach();
    disposeFirstSyncStart();
    disposeHistoryRefresh();
    store.getState().bindConversationHistoryActions(null);
    conversationHistory.dispose();
    disposePlanLibraryRefresh();
    disposeCalendar();
    store.getState().bindPlanLibraryActions(null);
    window.removeEventListener("enduragent-lifecycle", onLifecycle);
    window.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", dispose);
    desktopUpdateController.dispose();
    providerModelSettingsController.dispose();
    credentialSettingsController.dispose();
    athleteSettingsController.dispose();
    sessionSettingsController.dispose();
    telegramSettingsController.dispose();
    disposeDroppedRideImports();
    disposeDroppedChatAttachments();
    onboarding.dispose();
    onboardingAdapter.dispose();
    rideImportAdapter.dispose();
    firstSyncController.dispose();
    manualSyncController.dispose();
    trainingSyncCoordinator.dispose();
    disposeSignInHealth();
    chat.dispose();
    spendController.dispose();
    languageSettingsController.dispose();
    trainingContextController.dispose();
    planController.dispose();
    void clients.close();
  };
  window.addEventListener("pagehide", dispose, { once: true });
  return dispose;
}
