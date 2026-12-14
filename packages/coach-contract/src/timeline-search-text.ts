export const TIMELINE_SEARCH_MAX_TERMS = 16;

export interface TimelineSearchTextSpan {
  readonly start: number;
  readonly end: number;
}

const SEPARATORS = /[^\p{L}\p{N}]+/u;
const TOKEN = /[\p{L}\p{N}]+/gu;
const MARKS = /\p{M}/gu;

export function foldTimelineSearchText(value: string): string {
  return value.normalize("NFD").replace(MARKS, "").toLowerCase();
}

export function timelineSearchTerms(query: string): string[] {
  return query
    .normalize("NFC")
    .split(SEPARATORS)
    .filter((term) => term.length > 0)
    .slice(0, TIMELINE_SEARCH_MAX_TERMS);
}

export function findTimelineSearchMatches(
  text: string,
  terms: readonly string[],
): TimelineSearchTextSpan[] {
  const wanted = terms.map(foldTimelineSearchText).filter((term) => term.length > 0);
  if (wanted.length === 0) return [];
  const tokens = Array.from(text.matchAll(TOKEN), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    folded: foldTimelineSearchText(match[0]),
  }));
  return tokens
    .filter((token) => wanted.some((term) => token.folded.startsWith(term)))
    .map(({ start, end }) => ({ start, end }));
}
