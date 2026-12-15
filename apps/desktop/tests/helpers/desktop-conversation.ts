import {
  COACH_TIMELINE_RPC_METHOD_NAMES,
  type TimelinePageEntry,
} from "@enduragent/coach-contract";
import {
  createConversationStore,
  type ConversationStoreOptions,
  type ConversationStorePort,
} from "@enduragent/core";
import type { CoachTimelineStore } from "@enduragent/kernel/store";
import {
  openCoachTimeline,
  type CoachTimelineWiring,
} from "../../../../packages/coach/src/coach-timeline/wiring.js";
import {
  callConversationMethod,
  type ConversationRpcMethod,
} from "../../../../packages/coach/src/daemon/conversation-rpc.js";
import { IDLE_CHAT } from "../../../../packages/coach/tests/helpers/idle-chat.js";

export interface DesktopConversation {
  readonly store: ConversationStorePort;
  readonly timeline: CoachTimelineWiring;
  answer(request: {
    readonly method: string;
    readonly params: unknown;
  }): Promise<readonly string[] | undefined>;
  latestEntries(): Promise<readonly TimelinePageEntry[]>;
}

const TIMELINE_METHODS: ReadonlySet<string> = new Set(COACH_TIMELINE_RPC_METHOD_NAMES);

export async function openDesktopConversation(input: {
  readonly store: CoachTimelineStore;
  readonly root: string;
  readonly now: () => number;
  readonly jsonl?: Omit<ConversationStoreOptions, "terminalTurnIds">;
}): Promise<DesktopConversation> {
  let store: ConversationStorePort | undefined;
  const timeline = await openCoachTimeline({
    chat: IDLE_CHAT,
    withChatStore: async (work) => {
      if (store === undefined) throw new TypeError("conversation store is not open");
      return work(store);
    },
    planningCleanup: () => undefined,
    attachmentCleanup: async () => {},
    root: input.root,
    platform: undefined,
    store: input.store,
    timezone: () => "UTC",
    now: input.now,
    logger: { debug: () => {}, warn: () => {} },
  });
  store = timeline.route(
    createConversationStore(input.root, 0, {
      ...input.jsonl,
      terminalTurnIds: timeline.terminalTurnIds,
    }),
  );
  await timeline.start();
  const routed = store;
  return {
    store: routed,
    timeline,
    async answer(request) {
      if (!TIMELINE_METHODS.has(request.method)) return undefined;
      const result = await callConversationMethod(
        request.method as ConversationRpcMethod,
        request.params,
        timeline.operations,
      );
      return [JSON.stringify(result)];
    },
    async latestEntries() {
      const page = await timeline.operations.getTimelinePage({
        anchor: { kind: "latest" },
        limit: 25,
      });
      if (page.status !== "page") throw new TypeError("timeline page requires a restart");
      return page.items.map((item) => item.entry);
    },
  };
}
