import { MAX_TIMELINE_PAGE_ENTRIES } from "@enduragent/coach-contract";
import { chatPlan } from "../../../../packages/coach/src/desktop-chat/plan.js";
import { createNewChatFeed, type NewChatFeed } from "./new-chat-feed.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";

export interface BackendChatFeed extends NewChatFeed {
  follow(backend: PlanCreationBackend): Promise<void>;
  refresh(): Promise<void>;
}

// The new window reads the Chat only from chat.watch. This feed shows what the fake
// backend stored, and reads it again after every request, as the coach process does.
export function backendChatFeed(): BackendChatFeed {
  const feed = createNewChatFeed();
  let backend: PlanCreationBackend | undefined;
  let reading = Promise.resolve();

  const read = async (): Promise<void> => {
    if (backend === undefined) return;
    const latest = { anchor: { kind: "latest" }, limit: MAX_TIMELINE_PAGE_ENTRIES };
    const page = await backend.timelinePage(latest);
    if (page.status !== "page") throw new Error("The fake backend did not read the newest page");
    const plan = chatPlan(await backend.library());
    feed.show({
      today: backend.today(),
      items: page.items,
      reachedStart: page.reachedStart,
      plan,
      planPlaces: [...plan.decided, ...plan.pending].map(({ changeId }) => ({
        changeId,
        afterSeq: null,
      })),
    });
  };
  const refresh = (): Promise<void> => (reading = reading.then(read, read));

  return {
    ...feed,
    chat: { ...feed.chat, changed: () => void refresh() },
    async follow(next) {
      backend = next;
      await refresh();
    },
    refresh,
  };
}
