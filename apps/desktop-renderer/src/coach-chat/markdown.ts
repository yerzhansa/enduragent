import { createElement, Fragment, type ReactNode } from "react";
import type { UsageControlId } from "../usage-events/control-ids";
import { recordUsage } from "../usage-events/record";

export interface MarkdownLimits {
  readonly sourceCharacters: number;
  readonly workUnits: number;
  readonly nodes: number;
}

export const MARKDOWN_LIMITS: MarkdownLimits = Object.freeze({
  sourceCharacters: 100_000,
  workUnits: 500_000,
  nodes: 4_096,
});

const MAX_INLINE_DEPTH = 16;
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(?:[ \t]*([\w-]+))?[ \t]*$/u;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+)$/u;
const UNORDERED_ITEM = /^ {0,3}[-+*][ \t]+(.+)$/u;
const ORDERED_ITEM = /^ {0,3}(\d+)[.)][ \t]+(.+)$/u;
const TABLE_SEPARATOR = /^:?-{3,}:?$/u;
const BLOCK_WITHOUT_TEXT = /(?:^|\n) {0,3}(?:#{1,6}|[-+*]|\d{1,9}[.)])[ \t]*$/u;

class Budget {
  constructor(
    private workLeft: number,
    private nodesLeft: number,
  ) {}

  work(units: number): void {
    this.workLeft -= units;
    if (this.workLeft < 0) throw new RangeError();
  }

  node(): void {
    this.nodesLeft -= 1;
    if (this.nodesLeft < 0) throw new RangeError();
  }
}

function element(
  budget: Budget,
  tag: string,
  children: readonly ReactNode[],
  props: Record<string, unknown> | null = null,
): ReactNode {
  budget.node();
  return createElement(tag, props, ...children);
}

const REPLY_LINK_USAGE: UsageControlId = "chat.reply.link";

function openedReplyLink(): void {
  recordUsage({ name: "external_link_opened", properties: { target: "coach-reply" } });
}

function literal(budget: Budget, text: string): ReactNode {
  budget.node();
  return text;
}

function safeUrl(value: string): string | null {
  const unsafe = [...value].some((character) => character <= " " || character === "\u007f");
  if (unsafe || !URL.canParse(value)) return null;
  const { protocol, hostname, username, password, href } = new URL(value);
  const web = protocol === "http:" || protocol === "https:";
  return web && hostname !== "" && username === "" && password === "" ? href : null;
}

const isSpace = (character: string): boolean => character === "" || /\s/u.test(character);
const isWord = (character: string): boolean => /\w/u.test(character);

function opensEmphasis(text: string, index: number): boolean {
  const before = text.charAt(index - 1);
  if (text.charAt(index) === "_") return !isWord(before);
  const after = text.charAt(index + 1);
  return !isWord(before) && before !== "*" && !isSpace(after) && after !== "*";
}

function closesEmphasis(text: string, index: number): boolean {
  const after = text.charAt(index + 1);
  if (text.charAt(index) === "_") return !isWord(after);
  const before = text.charAt(index - 1);
  return !isSpace(before) && before !== "*" && !isWord(after) && after !== "*";
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  while (text.charAt(index - slashes - 1) === "\\") slashes += 1;
  return slashes % 2 === 1;
}

function findClosing(
  budget: Budget,
  text: string,
  from: number,
  marker: string,
  oneLine = true,
): number {
  for (let index = from; index <= text.length - marker.length; index += 1) {
    budget.work(1);
    if (oneLine && text.charAt(index) === "\n") return -1;
    if (text.startsWith(marker, index) && !isEscaped(text, index)) return index;
  }
  return -1;
}

type Link =
  | { readonly kind: "open" }
  | { readonly kind: "text"; readonly end: number }
  | {
      readonly kind: "link";
      readonly end: number;
      readonly label: string;
      readonly destination: string;
    };

function readLink(budget: Budget, text: string, start: number): Link {
  const labelEnd = findClosing(budget, text, start + 1, "]", false);
  if (labelEnd === -1) return { kind: "open" };
  if (text.charAt(labelEnd + 1) !== "(") return { kind: "text", end: labelEnd + 1 };
  let depth = 1;
  let destination = "";
  for (let index = labelEnd + 2; index < text.length; index += 1) {
    budget.work(1);
    let character = text.charAt(index);
    if (character === "\\" && index + 1 < text.length) {
      index += 1;
      character = text.charAt(index);
    } else if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        return {
          kind: "link",
          end: index + 1,
          label: text.slice(start + 1, labelEnd),
          destination,
        };
      }
    }
    destination += character;
  }
  return { kind: "open" };
}

function pairedTag(source: string, index: number): { marker: string; tag: string } | null {
  if (source.startsWith("**", index)) return { marker: "**", tag: "strong" };
  return source.startsWith("~~", index) ? { marker: "~~", tag: "del" } : null;
}

function inline(budget: Budget, source: string, depth = 0): ReactNode[] {
  if (source === "") return [];
  if (depth >= MAX_INLINE_DEPTH) return [literal(budget, source)];
  const nodes: ReactNode[] = [];
  let index = 0;
  let plain = "";
  const push = (node: () => ReactNode): void => {
    if (plain !== "") nodes.push(literal(budget, plain));
    plain = "";
    nodes.push(node());
  };
  const keepUntil = (end: number): void => {
    plain += source.slice(index, end);
    index = end;
  };

  while (index < source.length) {
    budget.work(1);
    const character = source.charAt(index);
    const paired = pairedTag(source, index);
    if (character === "\\" && index + 1 < source.length) {
      plain += source.charAt(index + 1);
      index += 2;
    } else if (character === "\n") {
      push(() => element(budget, "br", []));
      index += 1;
    } else if (character === "`") {
      const marker = /^`+/u.exec(source.slice(index))?.[0] ?? character;
      const start = index + marker.length;
      const closing = findClosing(budget, source, start, marker);
      if (closing === -1) {
        keepUntil(source.length);
        continue;
      }
      push(() => element(budget, "code", [literal(budget, source.slice(start, closing))]));
      index = closing + marker.length;
    } else if (paired !== null) {
      const { marker, tag } = paired;
      const start = index + marker.length;
      const closing = findClosing(budget, source, start, marker);
      if (closing === -1) keepUntil(source.length);
      else if (closing === start) keepUntil(start);
      else {
        const content = source.slice(start, closing);
        push(() => element(budget, tag, inline(budget, content, depth + 1)));
        index = closing + marker.length;
      }
    } else if (character === "[" && source.charAt(index - 1) !== "!") {
      const link = readLink(budget, source, index);
      if (link.kind === "open") {
        keepUntil(source.length);
        continue;
      }
      const href = link.kind === "link" ? safeUrl(link.destination) : null;
      if (link.kind !== "link" || href === null) {
        keepUntil(link.end);
        continue;
      }
      push(() =>
        element(budget, "a", inline(budget, link.label, depth + 1), {
          href,
          target: "_blank",
          rel: "noopener noreferrer",
          referrerPolicy: "no-referrer",
          "data-usage": REPLY_LINK_USAGE,
          onClick: openedReplyLink,
        }),
      );
      index = link.end;
    } else if ((character === "*" || character === "_") && opensEmphasis(source, index)) {
      const start = index + 1;
      const closing = findClosing(budget, source, start, character, character === "*");
      if (closing === -1) keepUntil(source.length);
      else if (closing === start || !closesEmphasis(source, closing)) keepUntil(start);
      else {
        const content = source.slice(start, closing);
        push(() => element(budget, "em", inline(budget, content, depth + 1)));
        index = closing + 1;
      }
    } else {
      keepUntil(index + 1);
    }
  }
  if (plain !== "") nodes.push(literal(budget, plain));
  return nodes;
}

function tableCells(budget: Budget, line: string): string[] {
  budget.work(line.length);
  const row = line.trim().replace(/^\|/u, "").replace(/\|$/u, "");
  const cells: string[] = [];
  let cell = "";
  let code = 0;
  for (const part of row.match(/\\\||`+|[^`|\\]+|[\s\S]/gu) ?? []) {
    if (part === "|" && code === 0) {
      cells.push(cell.trim());
      cell = "";
      continue;
    }
    if (part.startsWith("`")) {
      if (code === 0) code = part.length;
      else if (code === part.length) code = 0;
    }
    cell += part === "\\|" ? "|" : part;
  }
  return [...cells, cell.trim()];
}

function tableHeader(budget: Budget, lines: readonly string[], index: number): string[] | null {
  const [line = "", next] = lines.slice(index, index + 2);
  if (next === undefined || !line.includes("|")) return null;
  const header = tableCells(budget, line);
  const separator = tableCells(budget, next);
  const isTable =
    header.length === separator.length && separator.every((cell) => TABLE_SEPARATOR.test(cell));
  return isTable ? header : null;
}

function table(budget: Budget, header: readonly string[], rows: readonly string[][]): ReactNode {
  const head = header.map((cell) => element(budget, "th", inline(budget, cell), { scope: "col" }));
  const body = rows.map((row) =>
    element(
      budget,
      "tr",
      header.map((_, index) => element(budget, "td", inline(budget, row[index] ?? ""))),
    ),
  );
  const parts = [element(budget, "thead", [element(budget, "tr", head)])];
  if (body.length > 0) parts.push(element(budget, "tbody", body));
  return element(budget, "div", [element(budget, "table", parts)], {
    className: "chat-markdown__table-scroll my-[0.65em] max-w-full overflow-x-auto",
  });
}

function closesFence(line: string, marker: string): boolean {
  const closing = /^ {0,3}(`+|~+)[ \t]*$/u.exec(line)?.[1] ?? "";
  return closing.startsWith(marker);
}

function startsBlock(budget: Budget, lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  budget.work(line.length);
  return (
    [HEADING, UNORDERED_ITEM, ORDERED_ITEM, FENCE_OPENING].some((block) => block.test(line)) ||
    tableHeader(budget, lines, index) !== null
  );
}

function blocks(budget: Budget, source: string): ReactNode[] {
  const lines = source.replace(/\r\n?/gu, "\n").split("\n");
  const result: ReactNode[] = [];
  let index = 0;
  const takeWhile = (keep: (line: string) => boolean): string[] => {
    const taken: string[] = [];
    for (let line = lines[index]; line !== undefined && keep(line); line = lines[index]) {
      budget.work(line.length);
      taken.push(line);
      index += 1;
    }
    return taken;
  };

  while (index < lines.length) {
    const line = lines[index] ?? "";
    budget.work(line.length + 1);
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    const [, marker, language] = FENCE_OPENING.exec(line) ?? [];
    if (marker !== undefined) {
      const opening = index;
      index += 1;
      const content = takeWhile((next) => !closesFence(next, marker));
      const closed = index < lines.length;
      const text = (closed ? content : lines.slice(opening)).join("\n");
      const props = closed && language !== undefined ? { "data-language": language } : null;
      result.push(
        element(budget, "pre", [element(budget, "code", [literal(budget, text)], props)]),
      );
      index += 1;
      continue;
    }

    const [, level, title] = HEADING.exec(line) ?? [];
    if (level !== undefined && title !== undefined) {
      result.push(element(budget, `h${level.length}`, inline(budget, title)));
      index += 1;
      continue;
    }

    const header = tableHeader(budget, lines, index);
    if (header !== null) {
      index += 2;
      const rows = takeWhile((next) => next.trim() !== "" && next.includes("|"));
      result.push(
        table(
          budget,
          header,
          rows.map((row) => tableCells(budget, row)),
        ),
      );
      continue;
    }

    const ordered = ORDERED_ITEM.exec(line);
    if (ordered !== null || UNORDERED_ITEM.test(line)) {
      const item = ordered === null ? UNORDERED_ITEM : ORDERED_ITEM;
      const items = takeWhile((next) => item.test(next)).map((next) =>
        element(budget, "li", inline(budget, item.exec(next)?.at(-1) ?? "")),
      );
      const start = Number(ordered?.[1] ?? 1);
      const props = start === 1 ? null : { start };
      result.push(element(budget, ordered === null ? "ul" : "ol", items, props));
      continue;
    }

    index += 1;
    const more = takeWhile((next) => next.trim() !== "" && !startsBlock(budget, lines, index));
    result.push(element(budget, "p", inline(budget, [line, ...more].join("\n"))));
  }
  return result;
}

export function withoutUnfinishedBlock(text: string): string {
  return text.replace(BLOCK_WITHOUT_TEXT, "");
}

export function coachMarkdown(source: string, limits = MARKDOWN_LIMITS): ReactNode {
  if (source.length > limits.sourceCharacters) return source;
  try {
    const budget = new Budget(limits.workUnits, limits.nodes);
    budget.work(source.length);
    return createElement(Fragment, null, ...blocks(budget, source));
  } catch (error) {
    if (error instanceof RangeError) return source;
    throw error;
  }
}
