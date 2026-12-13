import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createConversationStore } from "@enduragent/core";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { openCoachTimeline } from "../src/coach-timeline/wiring.js";
import { copyFixtureHome, fixtureRunsHere } from "./helpers/coach-timeline-homes.js";
import { tempRoot } from "./helpers/continuous-coach.js";
import { IDLE_CHAT } from "./helpers/idle-chat.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function resetOpener(language: string): string {
  const catalog = JSON.parse(
    readFileSync(new URL(`../../i18n/catalogs/${language}.json`, import.meta.url), "utf8"),
  ) as { readonly coach: { readonly history: { readonly reset: string } } };
  return `${catalog.coach.history.reset}\n\n`;
}

function rewriteCoachTexts(home: string, coachTexts: Readonly<Record<string, string>>): void {
  const transcripts = join(home, "transcripts");
  for (const name of readdirSync(transcripts)) {
    const path = join(transcripts, name);
    const lines = readFileSync(path, "utf8")
      .split("\n")
      .map((line) => {
        const turnId = /"turnId":"([^"]+)"/u.exec(line)?.[1];
        const coachText = turnId === undefined ? undefined : coachTexts[turnId];
        if (coachText === undefined) return line;
        return JSON.stringify({ ...(JSON.parse(line) as object), coachText });
      });
    writeFileSync(path, lines.join("\n"));
  }
}

async function movedCoachTexts(home: string): Promise<Record<string, string>> {
  const store = openSqliteStorage(join(tempRoot(cleanups), "store.sqlite"));
  await runMigrations(store, MIGRATIONS);
  const jsonl = createConversationStore(home, 0, { platform: process.platform });
  const timeline = await openCoachTimeline({
    chat: IDLE_CHAT,
    root: home,
    platform: process.platform,
    store,
    timezone: () => "UTC",
    now: () => Date.parse("1998-03-20T12:00:00.000Z"),
    logger: { debug: () => undefined, warn: () => undefined },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => async () => undefined,
    attachmentCleanup: async () => undefined,
  });
  cleanups.push(async () => {
    await timeline.stop();
    await store.close();
  });
  expect(await timeline.start()).toMatchObject({ status: "done" });
  const page = await timeline.operations.getTimelinePage({
    anchor: { kind: "latest" },
    limit: 100,
  });
  if (page.status !== "page") throw new Error(`expected a page, got ${page.status}`);
  return Object.fromEntries(
    page.items.flatMap(({ entry }) =>
      entry.kind === "turn" ? [[entry.turnId, entry.coachText] as const] : [],
    ),
  );
}

describe.runIf(fixtureRunsHere("three-conversations"))(
  "a moved coach reply that opened a fresh session (X1)",
  () => {
    it("shows the reply without the old fresh-session opener, in any language", async () => {
      const fixture = copyFixtureHome("three-conversations");
      cleanups.push(() => rmSync(fixture.root, { recursive: true, force: true }));
      rewriteCoachTexts(fixture.home, {
        "turn-c01": `${resetOpener("en")}Keep today easy then.`,
        "turn-c03": `${resetOpener("de")}Dann passt die geplante Ausdauerfahrt.`,
        "turn-c04": `Nice. ${resetOpener("en").trim()} is what I said last week.`,
      });

      const texts = await movedCoachTexts(fixture.home);

      expect({
        c01: texts["turn-c01"],
        c03: texts["turn-c03"],
        c04: texts["turn-c04"],
      }).toEqual({
        c01: "Keep today easy then.",
        c03: "Dann passt die geplante Ausdauerfahrt.",
        c04: `Nice. ${resetOpener("en").trim()} is what I said last week.`,
      });
    });
  },
);
