import { MAX_TIMELINE_PAGE_ENTRIES } from "@enduragent/coach-contract";
import { createNewChatFeed, type NewChatFeed } from "./new-chat-feed.js";
import { chatPlanOf } from "./plan-change-chat.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";

export interface BackendChatFeed extends NewChatFeed {
  follow(backend: PlanCreationBackend): Promise<void>;
  refresh(): Promise<void>;
}

export function backendChatFeed(): BackendChatFeed {
  const feed = createNewChatFeed();
  let backend: PlanCreationBackend | undefined;
  let reading = Promise.resolve();

  const readDayAndPlan = async (): Promise<void> => {
    if (backend === undefined) return;
    feed.show({ today: backend.today(), ...(await chatPlanOf(backend)) });
  };
  const readEverything = async (): Promise<void> => {
    if (backend === undefined) return;
    const latest = { anchor: { kind: "latest" }, limit: MAX_TIMELINE_PAGE_ENTRIES };
    const page = await backend.timelinePage(latest);
    if (page.status !== "page") throw new Error("The fake backend did not read the newest page");
    feed.show({ items: page.items, reachedStart: page.reachedStart });
    await readDayAndPlan();
  };
  const readNext = (read: () => Promise<void>): Promise<void> =>
    (reading = reading.then(read, read));
  const refresh = (): Promise<void> => readNext(readEverything);

  return {
    ...feed,
    chat: { ...feed.chat, changed: () => void readNext(readDayAndPlan) },
    async follow(next) {
      backend = next;
      next.timelineGrew = () => void refresh();
      await refresh();
    },
    refresh,
  };
}
