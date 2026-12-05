import { afterEach, describe, expect, it } from "vitest";
import { SearchTimelineRpcResultSchema } from "@enduragent/coach-contract";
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

async function searchWith(drafts: CoachTimelineEntryDraft[], now = 0, timezone = "UTC") {
  const store = openSqliteStorage(":memory:");
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const timeline = createCoachTimelineRepository(store);
  await timeline.insertEntries(drafts);
  return createTimelineSearch({ store, timeline, timezone: () => timezone, now: () => now });
}

describe("searching the coach timeline", () => {
  it("pages the athlete's matches from the newest and says where each page sits", async () => {
    const search = await searchWith([
      turn(1, "1998-01-05", "Tempo on the hill"),
      turn(2, "1998-01-06", "Easy spin"),
      turn(3, "1998-01-07", "tempo again"),
      turn(4, "1998-01-08", "More TEMPO"),
      turn(5, "1998-01-09", "Rest", "Tempo tomorrow"),
    ]);
    const page = async (cursor?: Parameters<typeof search.searchTimeline>[0]["cursor"]) => {
      const result = await search.searchTimeline({
        query: "tempo",
        limit: 2,
        ...(cursor === undefined ? {} : { cursor }),
      });
      expect(SearchTimelineRpcResultSchema.parse(result)).toEqual(result);
      return result;
    };

    expect(await page()).toEqual({
      schemaVersion: 1,
      status: "results",
      total: 4,
      firstIndex: 2,
      matches: [
        { seq: 4, localDay: "1998-01-08" },
        { seq: 5, localDay: "1998-01-09" },
      ],
    });
    expect(await page({ kind: "before", seq: 4 })).toMatchObject({
      firstIndex: 0,
      matches: [{ seq: 1 }, { seq: 3 }],
    });
    expect(await page({ kind: "earliest" })).toMatchObject({
      firstIndex: 0,
      matches: [{ seq: 1 }, { seq: 3 }],
    });
    expect(await page({ kind: "after", seq: 3 })).toMatchObject({
      firstIndex: 2,
      matches: [{ seq: 4 }, { seq: 5 }],
    });
    expect(await page({ kind: "after", seq: 5 })).toMatchObject({
      total: 4,
      firstIndex: 4,
      matches: [],
    });
    expect(await page({ kind: "before", seq: 1 })).toMatchObject({ firstIndex: 0, matches: [] });
    expect(await page({ kind: "before", seq: 99 })).toEqual({
      schemaVersion: 1,
      status: "restart-required",
    });
    expect(await search.searchTimeline({ query: " !? ", limit: 5 })).toMatchObject({
      total: 0,
      matches: [],
    });
  });

  it("lists the days of a month that have entries, across the year end", async () => {
    const search = await searchWith(
      [turn(1, "1998-12-30", "One"), turn(2, "1998-12-31", "Two"), turn(3, "1999-01-01", "Three")],
      Date.UTC(1999, 0, 1, 20),
      "Asia/Tokyo",
    );
    expect(await search.listTimelineDays({ month: "1998-12" })).toEqual({
      schemaVersion: 1,
      month: "1998-12",
      days: ["1998-12-30", "1998-12-31"],
      firstDay: "1998-12-30",
      today: "1999-01-02",
    });
    expect(await search.listTimelineDays({ month: "1999-02" })).toMatchObject({ days: [] });
  });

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
  });
});
