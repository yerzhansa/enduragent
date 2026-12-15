import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConversationStore, type ConversationStorePort } from "@enduragent/core";
import type { EngineHostPorts } from "@enduragent/engine";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../../packages/kernel-node/src/sqlite/index.js";
import { openCoachTimeline } from "../../packages/coach/src/coach-timeline/wiring.js";

export interface DesktopConversation {
  readonly ports: Pick<
    EngineHostPorts,
    "chatStore" | "transcriptWriter" | "coachDecisions" | "conversationSearch"
  >;
  readonly close: () => Promise<void>;
}

export async function openDesktopConversation(
  ports: Pick<EngineHostPorts, "now" | "logger" | "config">,
): Promise<DesktopConversation> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "coach-eval-timeline-")));
  const store = openSqliteStorage(join(root, "store.db"));
  await runMigrations(store, MIGRATIONS);
  let jsonl: ConversationStorePort | undefined;
  const withJsonl = <T>(work: (chatStore: ConversationStorePort) => Promise<T>): Promise<T> => {
    if (jsonl === undefined) throw new Error("The eval conversation is not open yet.");
    return work(jsonl);
  };
  const timeline = await openCoachTimeline({
    withChatStore: withJsonl,
    planningCleanup: () => undefined,
    chat: {
      hold: (work) => work(),
      refusal: () => null,
      workoutSending: async () => false,
      closePostedBefore: async () => "closed",
    },
    attachmentCleanup: async () => undefined,
    root,
    platform: process.platform,
    store,
    timezone: () => ports.config.session.timezone,
    now: ports.now,
    logger: ports.logger,
  });
  jsonl = createConversationStore(root, 0, {
    platform: process.platform,
    terminalTurnIds: timeline.terminalTurnIds,
  });
  const chatStore = timeline.route(jsonl);
  await timeline.start();
  return {
    ports: {
      chatStore,
      transcriptWriter: chatStore,
      coachDecisions: chatStore,
      conversationSearch: timeline.conversationSearch,
    },
    close: async () => {
      await timeline.stop();
      await store.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
