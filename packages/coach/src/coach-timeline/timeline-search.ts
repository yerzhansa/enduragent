import {
  findTimelineSearchMatches,
  timelineSearchTerms,
  type ListTimelineDaysRpcParams,
  type ListTimelineDaysRpcResult,
  type SearchTimelineRpcParams,
  type SearchTimelineRpcResult,
  type TimelineSearchCursor,
} from "@enduragent/coach-contract";
import type { ConversationSearchPort, ConversationSearchSnippet } from "@enduragent/engine";
import {
  createCoachTimelineSearchRepository,
  type CoachTimelineRepository,
  type CoachTimelineSearchEngine,
  type CoachTimelineSearchWindow,
  type CoachTimelineStore,
} from "@enduragent/kernel/store";
import { localDayFormatter } from "./model-lines.js";
import { retriedTurnSeqs, type TimelineContentRecord } from "./records.js";

const SNIPPET_CHARS = 280;
const SNIPPET_LEAD_CHARS = 80;
const NO_RESULTS: SearchTimelineRpcResult = {
  schemaVersion: 1,
  status: "results",
  total: 0,
  firstIndex: 0,
  matches: [],
};

export interface TimelineSearchSupport {
  readonly sqliteVersion: string;
  readonly engine: CoachTimelineSearchEngine;
}

export interface TimelineSearch {
  readonly support: () => Promise<TimelineSearchSupport>;
  readonly searchTimeline: (request: SearchTimelineRpcParams) => Promise<SearchTimelineRpcResult>;
  readonly listTimelineDays: (
    request: ListTimelineDaysRpcParams,
  ) => Promise<ListTimelineDaysRpcResult>;
  readonly conversationSearch: ConversationSearchPort;
}

interface SpokenText {
  readonly speaker: ConversationSearchSnippet["speaker"];
  readonly text: string;
}

function spokenTextOf(record: TimelineContentRecord): SpokenText[] {
  switch (record.kind) {
    case "turn-completed":
    case "turn-interrupted":
      return [
        { speaker: "athlete", text: record.athleteText },
        { speaker: "coach", text: record.coachText },
      ];
    case "decision-requested":
      return [
        { speaker: "athlete", text: record.athleteText },
        { speaker: "coach", text: record.question },
      ];
    case "decision-answered":
      if (record.answer.kind === "message") return [];
      return [
        ...(record.answer.kind === "custom"
          ? [{ speaker: "athlete" as const, text: record.answer.text }]
          : []),
        { speaker: "coach", text: record.consequence },
      ];
    case "decision-continuation-completed":
      return [{ speaker: "coach", text: record.coachText }];
    case "decision-skipped":
    case "decision-abandoned":
      return [];
  }
}

function codePointStart(text: string, index: number): number {
  return /[\uDC00-\uDFFF]/u.test(text.charAt(index)) ? index - 1 : index;
}

function excerpt(text: string, matchStart: number): string {
  const from = codePointStart(text, Math.max(0, matchStart - SNIPPET_LEAD_CHARS));
  const to = codePointStart(text, Math.min(text.length, from + SNIPPET_CHARS));
  const body = text.slice(from, to).replace(/\s+/gu, " ").trim();
  return `${from > 0 ? "…" : ""}${body}${to < text.length ? "…" : ""}`;
}

function snippetOf(
  localDay: string,
  displayJson: string,
  terms: readonly string[],
): ConversationSearchSnippet | undefined {
  const spoken = spokenTextOf(JSON.parse(displayJson) as TimelineContentRecord).filter(
    ({ text }) => text.trim().length > 0,
  );
  for (const { speaker, text } of spoken) {
    const match = findTimelineSearchMatches(text, terms, "all-terms")[0];
    if (match !== undefined) return { localDay, speaker, text: excerpt(text, match.start) };
  }
  const first = spoken[0];
  return first === undefined
    ? undefined
    : { localDay, speaker: first.speaker, text: excerpt(first.text, 0) };
}

async function windowOf(
  timeline: CoachTimelineRepository,
  cursor: TimelineSearchCursor | undefined,
): Promise<CoachTimelineSearchWindow | null> {
  if (cursor === undefined) return { kind: "latest" };
  if (cursor.kind === "earliest") return cursor;
  const position = await timeline.readPosition(cursor.seq);
  return position === undefined ? null : { kind: cursor.kind, position };
}

function nextMonth(month: string): string {
  const [year = 0, index = 0] = month.split("-").map(Number);
  return index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, "0")}`;
}

export function createTimelineSearch(input: {
  readonly store: CoachTimelineStore;
  readonly timeline: CoachTimelineRepository;
  readonly timezone: () => string;
  readonly now: () => number;
}): TimelineSearch {
  const repository = createCoachTimelineSearchRepository(input.store);
  let probe: Promise<TimelineSearchSupport> | undefined;
  const support = () => {
    probe ??= repository.readSupport().then(({ sqliteVersion, fts }) => ({
      sqliteVersion,
      engine: fts ? ("fts" as const) : ("like" as const),
    }));
    return probe;
  };

  return {
    support,

    async searchTimeline({ query, limit, cursor }) {
      const terms = timelineSearchTerms(query);
      if (terms.length === 0) return NO_RESULTS;
      const search = { terms, mode: "phrase" as const, engine: (await support()).engine };
      const window = await windowOf(input.timeline, cursor);
      if (window === null) return { schemaVersion: 1, status: "restart-required" };
      const hits = await repository.readHits(search, window, limit);
      const first = hits[0];
      const total = await repository.countHits(search);
      const firstIndex =
        first !== undefined
          ? await repository.countHits(search, first)
          : window.kind === "after"
            ? total
            : 0;
      return {
        schemaVersion: 1,
        status: "results",
        total: Math.max(total, firstIndex + hits.length),
        firstIndex,
        matches: hits.map(({ seq, localDay }) => ({ seq, localDay })),
      };
    },

    async listTimelineDays({ month }) {
      return {
        schemaVersion: 1,
        month,
        days: await repository.readDays(`${month}-01`, `${nextMonth(month)}-01`),
        firstDay: (await repository.readFirstDay()) ?? null,
        today: localDayFormatter(input.timezone())(input.now()),
      };
    },

    conversationSearch: {
      async search({ query, from, to, limit }) {
        const terms = timelineSearchTerms(query);
        if (terms.length === 0) return { snippets: [], more: false };
        const hits = await repository.readHits(
          {
            terms,
            mode: "all-terms",
            engine: (await support()).engine,
            ...(from === undefined ? {} : { fromDay: from }),
            ...(to === undefined ? {} : { toDay: to }),
          },
          { kind: "latest" },
          limit + 1,
        );
        const newest = hits.slice(-limit).reverse();
        const read = await repository.readTexts(newest.map(({ seq }) => seq));
        const retried = await retriedTurnSeqs(input.timeline, read);
        const texts = new Map(
          read.filter(({ seq }) => !retried.has(seq)).map((text) => [text.seq, text]),
        );
        const snippets = newest.flatMap(({ seq }) => {
          const text = texts.get(seq);
          const snippet =
            text === undefined ? undefined : snippetOf(text.localDay, text.displayJson, terms);
          return snippet === undefined ? [] : [snippet];
        });
        return { snippets, more: hits.length > limit };
      },
    },
  };
}
