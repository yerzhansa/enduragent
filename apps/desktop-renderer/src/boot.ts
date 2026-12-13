import { mainChatLibrary } from "./calendar/life-happened";
import { flushSync } from "react-dom";
import {
  refreshOpenCalendarPage,
  refreshPlanCreationAfterSync,
  startCalendarPages,
  startCoachCards,
} from "./page-wiring";
import { createChatController } from "./chat/controller";
import { createConversationHistoryController } from "./settings/conversation-history-controller";
import { createDesktopCoachClientProvider } from "./coach-client";
import { createFirstSyncController } from "./first-sync";
import { createIntervalsSignInHealth } from "./intervals-sign-in-health";
import { createChatViewAdapter } from "./state/adapters/chat";
import { createFirstSyncViewAdapter } from "./state/adapters/first-sync";
import { createOnboardingViewAdapter } from "./state/adapters/onboarding";
import { createRideImportAdapter } from "./state/adapters/ride-import";
import {
  createAthleteSettingsAdapter,
  createConversationSettingsAdapter,
  createCoachSettingsAdapter,
  createCredentialSettingsAdapter,
} from "./state/adapters/settings";
import { createSpendSettingsAdapter, resumeChatWhenCapLifts } from "./state/adapters/spend";
import { createTelegramSettingsAdapter } from "./state/adapters/telegram";
import { createManualSyncViewAdapter } from "./state/adapters/sync";
import { createTrainingViewAdapter } from "./state/adapters/training";
import { createUpdateSettingsAdapter } from "./state/adapters/update";
import { EMPTY_PLAN_CHANGE_SURFACE, planChangeAfterHistoryErased } from "./state/chat-slice";
import { credentialDrafts } from "./state/credential-drafts";
import { restoreManualSyncFocus } from "./state/manual-sync-focus";
import { useEnduragentStore } from "./state/store";
import {
  canType,
  chatResumeDue,
  heldAiRecheckDue,
  intervalsConnectedNow,
  onboardingCredentialMutationsBlocked,
  setupReady,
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
import { startUsageEvents } from "./usage-events/wiring";

export type Disposer = () => void;

function focusComposer(): void {
  const composer = document.querySelector("#message");
  if (composer instanceof HTMLTextAreaElement) composer.focus();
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
    void chatController.start();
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
  const signInHealth = createIntervalsSignInHealth(
    tapUsageEvents(createDesktopCoachClientProvider(), usageEvents.controller),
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
      refreshPlanCreationAfterSync(store, () => chatController.refreshPlanCreation());
      void chatController.timeline.loadNewer();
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
  const chatAdapter = createChatViewAdapter({
    publish: (next) =>
      flushSync(() => {
        store.getState().setChatSurface(next);
      }),
  });
  const chatController = createChatController({
    clients,
    view: chatAdapter.view,
    readPlanLibrary: () => mainChatLibrary(store.getState().planLibrary.value),
    readPlanChange: () => store.getState().planChange,
    publishPlanChange: (next) => store.getState().setPlanChange(next),
    refreshPlanLibrary: async () => {
      await store.getState().planLibraryActions?.refresh();
    },
    openChat: () => store.getState().setActiveView("chat"),
    refreshTrainingContext: async () => {
      await Promise.all([trainingContextController.refresh(), planController.refresh()]);
    },
    refreshSpend: () => spendController.refresh(),
    refreshPlan: () => planController.refresh(true),
    readTimelinePage: (request) => window.enduragentAuth.getTimelinePage(request),
    migration: {
      read: () => window.enduragentAuth.getConversationMigration(),
      retry: () => window.enduragentAuth.retryConversationMigration(),
    },
    canType: () => canType(store.getState()),
    canDrain: () => setupReady(store.getState()),
    nativeAttachments: {
      choose: () => window.enduragentAuth.chooseChatAttachments(),
      paste: () => window.enduragentAuth.pasteChatAttachment(),
    },
    submitAthleteFeedback: (text) => window.enduragentAuth.submitAthleteFeedback({ text }),
  });
  const disposeSetupReadiness = store.subscribe((state, previousState) => {
    if (heldAiRecheckDue(state, previousState)) void chatController.recheckHeldAi();
    else if (chatResumeDue(state, previousState)) void chatController.resume();
    else if (!canType(previousState) && canType(state)) void chatController.start();
  });
  const disposeSpendCapResume = resumeChatWhenCapLifts(store, () => chatController.capLifted());
  let erasesEverything = false;
  const conversationHistory = createConversationHistoryController({
    read: () => window.enduragentAuth.getConversationHistory(),
    erase: (scope) => {
      erasesEverything = scope === "everything";
      return window.enduragentAuth.deleteConversationHistory(scope);
    },
    afterErase: async () => {
      if (erasesEverything) store.getState().forgetCoachSetupReceipts();
      store.getState().setPlanChange(planChangeAfterHistoryErased(store.getState().planChange));
      await Promise.all([chatController.historyErased(), planController.refresh(true)]);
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
  function openPlanChangeInChat(): void {
    chatController.requestPlanLibraryFocus("change");
    const state = store.getState();
    const planId = state.planLibrary.value?.active?.planId ?? null;
    state.setPlanChange({
      ...(state.planChange.planId === planId ? state.planChange : EMPTY_PLAN_CHANGE_SURFACE),
      open: true,
      textRouting: true,
      planId,
    });
    store.getState().setActiveView("chat");
  }
  store.getState().bindPlanLibraryActions({
    refresh: () => planController.refresh(true),
    changeInChat: () => {
      openPlanChangeInChat();
      requestAnimationFrame(focusComposer);
    },
  });
  const disposePlanLibraryRefresh = subscribePlanLibraryRefresh(planController);
  const disposeCalendar = startCalendarPages(store, clients);
  const disposeCoachCards = startCoachCards(store, chatController);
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
  store.getState().bindChatActions({
    closePlanChange: () => chatController.closePlanChange(),
    previewPlanChange: (intent) => void chatController.previewPlanChange(intent),
    applyPlanChange: (decision) => void chatController.applyPlanChange(decision),
    submit: (message, attachmentIds) => chatController.submit(message, attachmentIds),
    chooseAttachments: () => chatController.chooseAttachments(),
    pasteAttachment: () => chatController.pasteAttachment(),
    receiveAttachmentAdmissions: (results) => chatController.receiveAttachmentAdmissions(results),
    saveAttachmentDraftText: (text) => chatController.saveAttachmentDraftText(text),
    removeAttachment: (attachmentId) => chatController.removeAttachment(attachmentId),
    retryAttachment: (attachmentId) => chatController.retryAttachment(attachmentId),
    selectAttachmentWorkout: (attachmentId, workoutId) =>
      chatController.selectAttachmentWorkout(attachmentId, workoutId),
    retryPlanCreationLoad: () => chatController.retryPlanCreationLoad(),
    openPlanCreation: () => void chatController.openPlanCreation(),
    startPlanCreation: () => void chatController.startPlanCreation(),
    setPlanCreation: (setInput) => void chatController.setPlanCreation(setInput),
    quickChangePlanCreation: (change) => void chatController.quickChangePlanCreation(change),
    editPlanCreationStep: (step) => chatController.editPlanCreationStep(step),
    readPlanCreationLimits: (text) => void chatController.readPlanCreationLimits(text),
    removePlanCreationLimit: (index) => chatController.removePlanCreationLimit(index),
    confirmPlanCreationLimits: () => void chatController.confirmPlanCreationLimits(),
    openPlanCreationDiscard: () => chatController.openPlanCreationDiscard(),
    cancelPlanCreationDiscard: () => chatController.cancelPlanCreationDiscard(),
    confirmPlanCreationDiscard: () => void chatController.confirmPlanCreationDiscard(),
    openPlanCreationActivate: () => chatController.openPlanCreationActivate(),
    cancelPlanCreationActivate: () => chatController.cancelPlanCreationActivate(),
    confirmPlanCreationActivate: () => void chatController.confirmPlanCreationActivate(),
    stop: () => chatController.stop(),
    removeQueued: (id) => chatController.removeQueued(id),
    runQueuedCommand: (id) => void chatController.runQueuedCommand(id),
    retryQueuedTurn: (claimId) => void chatController.retryQueuedTurn(claimId),
    retry: () => void chatController.retry(),
    discardRetry: () => void chatController.discardRetry(),
    openOpenRouterCredits: () =>
      void window.enduragentAuth.openOpenRouterPage("credits").catch(() => false),
    recheckHeldAi: () => void chatController.recheckHeldAi(),
    loadEarlier: () => void chatController.loadEarlier(),
    loadLater: () => void chatController.timeline.loadLater(),
    loadTimelineWindow: (anchor) =>
      void (anchor.kind === "latest"
        ? chatController.timeline.reload()
        : chatController.timeline.loadWindow(anchor)),
    searchTimeline: (request) => window.enduragentAuth.searchTimeline(request),
    listTimelineDays: (request) => window.enduragentAuth.listTimelineDays(request),
    retryHydration: () => void chatController.retryHydration(),
    retryMigration: () => void chatController.retryMigration(),
    retryDecision: () => void chatController.retryDecision(),
    retryFirstSync: () => void firstSyncController.retry(),
    answerDecision: (decisionId, answer) => void chatController.answerDecision(decisionId, answer),
    skipDecision: (decisionId) => void chatController.skipDecision(decisionId),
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
    heading?.focus();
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
      void chatController.refreshAttachments();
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
  const disposeDroppedChatAttachments = window.enduragentAuth.onDroppedChatAttachments((event) => {
    if (event.phase === "started") {
      return chatController.beginDroppedAttachmentAdmission(event.operationId);
    }
    chatController.settleDroppedAttachmentAdmission(event.operationId, event.results);
  });

  void languageSettingsController.start();
  void trainingContextController.start();
  void planController.start();
  spendController.start();
  void telegramSettingsController.activate();
  void chatController.start();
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
    store.getState().bindChatActions(null);
    store.getState().bindSettingsPorts(null);
    store.getState().bindSyncActions(null);
    store.getState().bindRideImportActions(null);
    store.getState().bindTrainingExportActions(null);
    store.getState().bindOnboardingActions(null);
    usageEvents.dispose();
    disposeSetupReadiness();
    disposeFirstSyncStart();
    disposeSpendCapResume();
    disposeHistoryRefresh();
    store.getState().bindConversationHistoryActions(null);
    conversationHistory.dispose();
    disposePlanLibraryRefresh();
    disposeCoachCards();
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
    chatController.dispose();
    spendController.dispose();
    languageSettingsController.dispose();
    trainingContextController.dispose();
    planController.dispose();
    void clients.close();
  };
  window.addEventListener("pagehide", dispose, { once: true });
  return dispose;
}
