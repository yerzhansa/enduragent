import { createHash } from "node:crypto";
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { importCoachTimeline } from "../src/coach-timeline/importer.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { copyFixtureHome, fixtureRunsHere } from "./helpers/coach-timeline-homes.js";

const NOW = Date.parse("1998-04-01T07:00:00.000Z");
const roots: string[] = [];
const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function options(prefix: string) {
  return [
    {
      id: `${prefix}-sat`,
      label: "Saturday",
      description: "Ride long on Saturday.",
      recommended: true,
      consequence: "The long ride moves to Saturday.",
    },
    {
      id: `${prefix}-sun`,
      label: "Sunday",
      description: "Ride long on Sunday.",
      recommended: false,
      consequence: "The long ride moves to Sunday.",
    },
  ];
}

function appendOpenLegacyDecision(home: string): void {
  const digest = createHash("sha256").update("desktop").digest("hex");
  appendFileSync(
    join(home, "transcripts", `${digest}.jsonl`),
    `${JSON.stringify({
      version: 1,
      kind: "decision-requested",
      chatId: "desktop",
      turnId: "turn-c09",
      decisionId: "dec-c02",
      toolCallId: "dec-c02-tool-call",
      messageId: "dec-c02-message",
      athleteText: "Which day for the long ride?",
      question: "Ride long on Saturday or Sunday?",
      options: options("dec-c02"),
      requestedAt: "1998-03-14T09:00:00.000Z",
    })}\n`,
  );
}

async function prepare() {
  const fixture = copyFixtureHome("three-conversations");
  roots.push(fixture.root);
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const repository = createCoachTimelineRepository(store);
  const input = {
    root: fixture.home,
    platform: fixture.seed.platform,
    repository,
    store,
    timezone: fixture.seed.timezone,
    now: () => NOW,
  };
  const conversation = await SqliteConversationStore.open({
    repository,
    timezone: () => fixture.seed.timezone,
    now: () => NOW,
    compaction: new ConversationCompactionScheduler({
      localDay: () => "1998-06-01",
      onError: () => undefined,
    }),
  });
  const failFirstImport = async () => {
    expect(
      await importCoachTimeline({ ...input, tamper: (drafts) => drafts.slice(1) }),
    ).toMatchObject({ status: "failed" });
  };
  const retryImport = async () => {
    expect(await importCoachTimeline(input)).toEqual({ status: "done" });
    await conversation.refresh();
  };
  return { fixture, input, conversation, failFirstImport, retryImport };
}

function liveDecision(decisionId: string) {
  return {
    decision: {
      status: "unanswered" as const,
      decisionId,
      chatId: "desktop",
      messageId: `${decisionId}-message`,
      question: "Ride long on Saturday or Sunday?",
      options: options(decisionId),
    },
    turnId: `${decisionId}-turn`,
    toolCallId: `${decisionId}-call`,
    athleteText: "When should I ride long?",
    requestedAt: new Date(NOW).toISOString(),
  };
}

describe.runIf(fixtureRunsHere("three-conversations"))(
  "the active decision after a retried timeline migration",
  () => {
    it("stays the live open decision", async () => {
      const { conversation, failFirstImport, retryImport } = await prepare();
      await failFirstImport();
      await conversation.appendDecisionRequested(liveDecision("live-d2"));

      await retryImport();

      expect(await conversation.getDecision()).toMatchObject({
        decisionId: "live-d2",
        status: "unanswered",
      });
    });

    it("is not an open legacy decision the live conversation moved past", async () => {
      const { fixture, conversation, failFirstImport, retryImport } = await prepare();
      appendOpenLegacyDecision(fixture.home);
      await failFirstImport();
      await conversation.appendTurnRecord("turn-completed", {
        chatId: "desktop",
        turnId: "turn-live",
        completedAt: new Date(NOW).toISOString(),
        athleteText: "Live question",
        coachText: "Live answer",
      });

      await retryImport();

      expect(await conversation.getDecision()).toBeNull();
      expect(await conversation.getDecision("dec-c02")).toMatchObject({ status: "unanswered" });
      await expect(
        conversation.appendDecisionRequested(liveDecision("live-d3")),
      ).resolves.toMatchObject({ decisionId: "live-d3" });
    });

    it("is the open decision of the current conversation after a first-time move", async () => {
      const { fixture, input, conversation } = await prepare();
      appendOpenLegacyDecision(fixture.home);

      expect(await importCoachTimeline(input)).toEqual({ status: "done" });
      await conversation.refresh();

      expect(await conversation.getDecision()).toMatchObject({
        decisionId: "dec-c02",
        status: "unanswered",
      });
    });
  },
);
