import { existsSync, rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createConversationStore } from "@enduragent/core";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { chatQueuePath } from "../src/coach-timeline/legacy-files.js";
import { openCoachTimeline } from "../src/coach-timeline/wiring.js";
import { copyFixtureHome, fixtureRunsHere } from "./helpers/coach-timeline-homes.js";

const NOW = Date.parse("1998-06-05T12:00:00.000Z");
const roots: string[] = [];
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function prepareWithLiveClaim() {
  const fixture = copyFixtureHome("three-conversations");
  roots.push(fixture.root);
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  let timeline: Awaited<ReturnType<typeof openCoachTimeline>> | undefined;
  const chatStore = createConversationStore(fixture.home, 0, {
    platform: fixture.seed.platform,
    terminalTurnIds: (chatId) => timeline?.terminalTurnIds(chatId),
  });
  timeline = await openCoachTimeline({
    root: fixture.home,
    platform: fixture.seed.platform,
    store,
    timezone: () => fixture.seed.timezone,
    now: () => NOW,
    logger: { debug: () => {}, warn: () => {} },
    withChatStore: (work) => work(chatStore),
    planningCleanup: () => async () => {},
    attachmentCleanup: async () => {},
  });
  expect(await timeline.start()).toEqual({ status: "done" });
  chatStore.enqueueChatMessage("desktop", "submission-1", "Can I ride tomorrow?", "queued-1");
  const claimed = chatStore.claimChatQueue("desktop", "claim-1", "turn-live", ["queued-1"]);
  return { fixture, timeline, chatStore, claimed };
}

describe.runIf(fixtureRunsHere("three-conversations"))(
  "Delete history while the queue runs a turn",
  () => {
    it("refuses and leaves the claim alone while the reply is still on its way", async () => {
      const { timeline, chatStore, claimed } = await prepareWithLiveClaim();

      const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });

      expect(result).toEqual({ schemaVersion: 1, status: "busy" });
      const after = chatStore.getChatQueue("desktop");
      expect(after.revision).toBe(claimed.revision);
      expect(after.retryRequired).toBeUndefined();
      expect(chatStore.completeChatQueueClaim("desktop", "claim-1").items).toEqual([]);
    });

    it("refuses and leaves the claim for its run to complete once the reply is saved", async () => {
      const { fixture, timeline, chatStore, claimed } = await prepareWithLiveClaim();
      await timeline.conversation.appendTurnRecord("turn-completed", {
        chatId: "desktop",
        turnId: "turn-live",
        completedAt: new Date(NOW).toISOString(),
        athleteText: "Can I ride tomorrow?",
        coachText: "Yes, keep it easy.",
      });

      const result = await timeline.operations.deleteConversationHistory({ scope: "everything" });

      expect(result).toEqual({ schemaVersion: 1, status: "busy" });
      expect(existsSync(chatQueuePath(fixture.home))).toBe(true);
      expect(chatStore.getChatQueue("desktop").revision).toBe(claimed.revision);
      expect(chatStore.completeChatQueueClaim("desktop", "claim-1").items).toEqual([]);
    });
  },
);
