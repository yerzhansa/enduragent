import { findTimelineSearchMatches, timelineSearchTerms } from "@enduragent/coach-contract";
import type { ConversationSearchPort, ConversationSearchSnippet } from "@enduragent/engine";
import {
  createCoachTimelineSearchRepository,
  type CoachTimelineRepository,
  type CoachTimelineSearchEngine,
  type CoachTimelineStore,
} from "@enduragent/kernel/store";
import { retriedTurnSeqs, type TimelineContentRecord } from "./records.js";

const SNIPPET_CHARS = 280;
const SNIPPET_LEAD_CHARS = 80;

export interface TimelineSearchSupport {
  readonly sqliteVersion: string;
  readonly engine: CoachTimelineSearchEngine;
}

export interface TimelineSearch {
  readonly support: () => Promise<TimelineSearchSupport>;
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
    const match = findTimelineSearchMatches(text, terms)[0];
    if (match !== undefined) return { localDay, speaker, text: excerpt(text, match.start) };
  }
  const first = spoken[0];
  return first === undefined
    ? undefined
    : { localDay, speaker: first.speaker, text: excerpt(first.text, 0) };
}

export function createTimelineSearch(input: {
  readonly store: CoachTimelineStore;
  readonly timeline: CoachTimelineRepository;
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

    conversationSearch: {
      async search({ query, from, to, limit }) {
        const terms = timelineSearchTerms(query);
        if (terms.length === 0) return { snippets: [], more: false };
        const hits = await repository.readHits(
          {
            terms,
            engine: (await support()).engine,
            ...(from === undefined ? {} : { fromDay: from }),
            ...(to === undefined ? {} : { toDay: to }),
          },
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
