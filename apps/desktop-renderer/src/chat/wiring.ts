import type { ChatWiring, ChatWiringInput } from "../coach-chat/wiring";
import { mainChatLibrary } from "../calendar/life-happened";
import { refreshPlanCreationAfterSync, startCoachCards } from "../page-wiring";
import { createChatViewAdapter } from "../state/adapters/chat";
import { resumeChatWhenCapLifts } from "../state/adapters/spend";
import { EMPTY_PLAN_CHANGE_SURFACE, planChangeAfterHistoryErased } from "../state/chat-slice";
import { canType, chatResumeDue, heldAiRecheckDue, setupReady } from "../state/onboarding-slice";
import { flushSync } from "react-dom";
import { createChatController } from "./controller";

export function startOldChat(input: ChatWiringInput): ChatWiring {
  const { store, clients } = input;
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
    refreshTrainingContext: input.refreshTraining,
    refreshSpend: input.refreshSpend,
    refreshPlan: input.refreshPlan,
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
  const disposeCoachCards = startCoachCards(store, chatController);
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
    retryFirstSync: () => input.retryFirstSync(),
    answerDecision: (decisionId, answer) => void chatController.answerDecision(decisionId, answer),
    skipDecision: (decisionId) => void chatController.skipDecision(decisionId),
  });

  return {
    start: () => void chatController.start(),
    async historyErased() {
      store.getState().setPlanChange(planChangeAfterHistoryErased(store.getState().planChange));
      await chatController.historyErased();
    },
    openPlanChange: openPlanChangeInChat,
    dropped(event) {
      if (event.phase === "started") {
        return chatController.beginDroppedAttachmentAdmission(event.operationId);
      }
      chatController.settleDroppedAttachmentAdmission(event.operationId, event.results);
    },
    dispose() {
      store.getState().bindChatActions(null);
      disposeSetupReadiness();
      disposeSpendCapResume();
      disposeCoachCards();
      chatController.dispose();
    },
    synced() {
      refreshPlanCreationAfterSync(store, () => chatController.refreshPlanCreation());
      void chatController.timeline.loadNewer();
    },
    modelChanged: () => void chatController.refreshAttachments(),
  };
}
