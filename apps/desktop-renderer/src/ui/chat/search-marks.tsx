import { findTimelineSearchMatches } from "@enduragent/coach-contract";
import { createContext, useContext, useMemo, type ReactNode } from "react";

export interface SearchHighlight {
  readonly terms: readonly string[];
  readonly current: boolean;
}

export interface TimelineSearchMarks {
  readonly terms: readonly string[];
  readonly currentRowId: string | null;
}

const MARK_CLASS = "rounded-chip bg-brand-soft px-0.5 text-ink";
const CURRENT_MARK_CLASS = `${MARK_CLASS} outline-2 outline-brand`;
const BLOCKS = new Set([
  "P",
  "LI",
  "UL",
  "OL",
  "PRE",
  "BLOCKQUOTE",
  "TABLE",
  "TR",
  "TD",
  "TH",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);

export const TimelineSearchMarksContext = createContext<TimelineSearchMarks | null>(null);

export function useRowHighlight(rowId: string): SearchHighlight | null {
  const marks = useContext(TimelineSearchMarksContext);
  const terms = marks?.terms;
  const current = marks?.currentRowId === rowId;
  return useMemo(
    () => (terms === undefined || terms.length === 0 ? null : { terms, current }),
    [terms, current],
  );
}

function markClass(highlight: SearchHighlight, index: number): string {
  return highlight.current && index === 0 ? CURRENT_MARK_CLASS : MARK_CLASS;
}

export function highlightText(text: string, highlight: SearchHighlight | null): ReactNode {
  if (highlight === null) return text;
  const spans = findTimelineSearchMatches(text, highlight.terms, "phrase");
  if (spans.length === 0) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  spans.forEach((span, index) => {
    if (span.start > at) parts.push(text.slice(at, span.start));
    parts.push(
      <mark
        key={span.start}
        data-search-mark=""
        data-current={highlight.current && index === 0 ? "" : undefined}
        className={markClass(highlight, index)}
      >
        {text.slice(span.start, span.end)}
      </mark>,
    );
    at = span.end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

function unmark(root: HTMLElement): void {
  const marks = root.querySelectorAll("mark[data-search-mark]");
  for (const mark of marks) mark.replaceWith(...mark.childNodes);
  if (marks.length > 0) root.normalize();
}

function blockOf(node: Node, root: HTMLElement): Node {
  let parent = node.parentNode;
  while (parent !== null && parent !== root && !BLOCKS.has(parent.nodeName)) {
    parent = parent.parentNode;
  }
  return parent ?? root;
}

interface Piece {
  readonly node: Text;
  readonly start: number;
}

function textPieces(root: HTMLElement): { text: string; pieces: Piece[] } {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const pieces: Piece[] = [];
  let text = "";
  let block: Node | null = null;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!(node instanceof Text) || node.data.length === 0) continue;
    const owner = blockOf(node, root);
    if (block !== null && owner !== block) text += "\n";
    block = owner;
    pieces.push({ node, start: text.length });
    text += node.data;
  }
  return { text, pieces };
}

function wrap(node: Text, from: number, to: number, className: string, current: boolean): void {
  if (to < node.data.length) node.splitText(to);
  const target = from > 0 ? node.splitText(from) : node;
  const mark = node.ownerDocument.createElement("mark");
  mark.dataset.searchMark = "";
  if (current) mark.dataset.current = "";
  mark.className = className;
  target.replaceWith(mark);
  mark.append(target);
}

export function markSearchMatches(root: HTMLElement, highlight: SearchHighlight | null): void {
  unmark(root);
  if (highlight === null) return;
  const { text, pieces } = textPieces(root);
  const spans = findTimelineSearchMatches(text, highlight.terms, "phrase");
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (span === undefined) continue;
    const current = highlight.current && index === 0;
    for (let piece = pieces.length - 1; piece >= 0; piece -= 1) {
      const entry = pieces[piece];
      if (entry === undefined) continue;
      const from = Math.max(span.start, entry.start) - entry.start;
      const to = Math.min(span.end, entry.start + entry.node.data.length) - entry.start;
      if (from < to) wrap(entry.node, from, to, markClass(highlight, index), current);
    }
  }
}
