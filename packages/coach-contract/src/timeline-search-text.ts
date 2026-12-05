export const TIMELINE_SEARCH_QUERY_MAX_CHARS = 200;
export const TIMELINE_SEARCH_MAX_TERMS = 16;

export type TimelineSearchMode = "phrase" | "all-terms";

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
  mode: TimelineSearchMode,
): TimelineSearchTextSpan[] {
  const wanted = terms.map(foldTimelineSearchText).filter((term) => term.length > 0);
  if (wanted.length === 0) return [];
  const tokens = Array.from(text.matchAll(TOKEN), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    folded: foldTimelineSearchText(match[0]),
  }));
  if (mode === "all-terms") {
    return tokens
      .filter((token) => wanted.some((term) => token.folded.startsWith(term)))
      .map(({ start, end }) => ({ start, end }));
  }
  const last = wanted.length - 1;
  const matches: TimelineSearchTextSpan[] = [];
  for (let index = 0; index + last < tokens.length; index += 1) {
    const window = tokens.slice(index, index + wanted.length);
    const first = window[0];
    const final = window[last];
    const fits = wanted.every((term, offset) => {
      const token = window[offset]?.folded ?? "";
      return offset === last ? token.startsWith(term) : token === term;
    });
    if (!fits || first === undefined || final === undefined) continue;
    matches.push({ start: first.start, end: final.end });
    index += last;
  }
  return matches;
}
