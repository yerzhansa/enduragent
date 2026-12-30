import type { DesktopCoachClientProvider } from "../coach-client";
import type { useEnduragentStore } from "../state/store";
import type { UsageEventRecorder } from "../usage-events/types";
import { createCoachChat } from "./actions";

export interface ChatWiringInput {
  readonly store: typeof useEnduragentStore;
  readonly clients: DesktopCoachClientProvider;
  readonly refreshTraining: () => Promise<void>;
  readonly refreshPlan: () => Promise<void>;
  readonly refreshSpend: () => Promise<void>;
  readonly usageEvents: UsageEventRecorder;
}

export interface ChatWiring {
  start(): void;
  openPlanChange(): void;
  dropped(event: DroppedChatFiles): boolean | void;
  dispose(): void;
}

type DroppedChatFiles = Parameters<
  Parameters<Window["enduragentAuth"]["onDroppedChatAttachments"]>[0]
>[0];

export function startCoachChat(input: ChatWiringInput): ChatWiring {
  const { store, clients } = input;
  const bridge = window.enduragentAuth;
  const chat = createCoachChat({
    clients,
    storage: window.localStorage,
    read: () => store.getState().coachChat,
    show: (change) => store.getState().showCoachChat(change),
    readPage: (request) => bridge.getTimelinePage(request),
    moveOldMessages: () => bridge.retryConversationMigration(),
    pickFiles: (from) =>
      from === "choose" ? bridge.chooseChatAttachments() : bridge.pasteChatAttachment(),
    record: (event) => input.usageEvents.record(event),
  });
  store.getState().bindCoachChatActions(chat.actions);
  window.addEventListener("focus", chat.focused);
  const stopFollowing = store.subscribe(({ coachChat }, previous) => {
    const before = previous.coachChat.state;
    const now = coachChat.state;
    if (before === null || now === null || now === before) return;
    if (now.plan !== before.plan) void input.refreshPlan();
    if (before.reply !== null && now.reply?.turnId !== before.reply.turnId) {
      void input.refreshTraining();
      void input.refreshSpend();
    }
  });
  return {
    start: chat.ready,
    openPlanChange: () => store.getState().setActiveView("chat"),
    dropped: chat.dropped,
    dispose() {
      stopFollowing();
      window.removeEventListener("focus", chat.focused);
      store.getState().bindCoachChatActions(null);
      chat.close();
    },
  };
}
