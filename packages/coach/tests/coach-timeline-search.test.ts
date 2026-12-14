import { afterEach, describe, expect, it } from "vitest";
import {
  createCoachTimelineRepository,
  runMigrations,
  type CoachTimelineEntryDraft,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createTimelineSearch } from "../src/coach-timeline/timeline-search.js";

const stores: ReturnType<typeof openSqliteStorage>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
});

function turn(
  index: number,
  day: string,
  athleteText: string,
  coachText = "Noted.",
): CoachTimelineEntryDraft {
  const completedAt = `${day}T0${index % 10}:00:00.000Z`;
  return {
    id: `turn-${index}`,
    kind: "turn",
    occurredAtMs: Date.parse(completedAt),
    localDay: day,
    displayJson: JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: `turn-${index}`,
      completedAt,
      athleteText,
      coachText,
    }),
    modelJson: null,
    modelTokens: 0,
    source: "live",
  };
}

async function searchWith(drafts: CoachTimelineEntryDraft[]) {
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const timeline = createCoachTimelineRepository(store);
  await timeline.insertEntries(drafts);
  return createTimelineSearch({ store, timeline });
}

describe("searching the coach timeline", () => {
  it("gives the coach the newest snippets first, cut around the first match", async () => {
    const filler = "Steady endurance work keeps the base strong and the legs fresh. ".repeat(6);
    const search = await searchWith([
      turn(1, "1998-02-01", "Threshold test went well"),
      turn(2, "1998-02-02", "Easy day", `${filler}Then a threshold block. ${filler}`),
      turn(3, "1998-02-03", "Which threshold power should I use?"),
    ]);

    const newest = await search.conversationSearch.search({ query: "threshold", limit: 2 });
    expect(newest.more).toBe(true);
    expect(newest.snippets.map(({ localDay }) => localDay)).toEqual(["1998-02-03", "1998-02-02"]);
    expect(newest.snippets[0]).toEqual({
      localDay: "1998-02-03",
      speaker: "athlete",
      text: "Which threshold power should I use?",
    });
    const cut = newest.snippets[1];
    expect(cut?.speaker).toBe("coach");
    expect(cut?.text).toMatch(/^….*Then a threshold block\..*…$/u);
    expect(cut?.text.length).toBeLessThanOrEqual(282);

    const ranged = await search.conversationSearch.search({
      query: "THRESHOLD test",
      from: "1998-02-01",
      to: "1998-02-01",
      limit: 8,
    });
    expect(ranged).toEqual({
      snippets: [{ localDay: "1998-02-01", speaker: "athlete", text: "Threshold test went well" }],
      more: false,
    });
    expect(await search.conversationSearch.search({ query: " !? ", limit: 5 })).toEqual({
      snippets: [],
      more: false,
    });
  });
});
