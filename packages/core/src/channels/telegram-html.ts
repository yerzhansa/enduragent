import { escapeHtmlText } from "./html-escape.js";
import { truncateUtf16Safe } from "../text-truncate.js";

export function markdownToTelegramHtml(md: string): string {
  const { text: noTables, tables } = extractTables(md);

  const { text, fences } = extractFences(noTables);

  let html = escapeHtmlText(text);

  html = html.replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>");

  html = html.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

  html = html.replace(/(?<![\w*])\*(?![\s*])([^*\n]+?)(?<![\s*])\*(?![\w*])/g, "<i>$1</i>");
  html = html.replace(/(?<!\w)_([^_]+?)_(?!\w)/g, "<i>$1</i>");

  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g,
    (_, label: string, url: string) => `<a href="${escapeHtmlAttrPreEscaped(url)}">${label}</a>`,
  );

  html = html.replace(/`([^`]+?)`/g, "<code>$1</code>");

  html = html.replace(/~~(.+?)~~/g, "<s>$1</s>");

  html = html.replace(/^[-*]\s+/gm, "• ");

  html = html.replace(/\[\[__TBL_(\d+)__\]\]/g, (_, idx) => tables[Number(idx)] ?? "");
  return html.replace(
    /\[\[__FENCE_(\d+)__\]\]/g,
    (_, idx) => `<pre>${escapeHtmlText(fences[Number(idx)] ?? "")}</pre>`,
  );
}

function escapeHtmlAttrPreEscaped(s: string): string {
  return s.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const FENCE_RE = /```[^\n]*\n?([\s\S]*?)```/g;

function extractFences(md: string): { text: string; fences: string[] } {
  const fences: string[] = [];
  const text = md.replace(FENCE_RE, (_, body: string) => {
    const idx = fences.length;
    fences.push(body);
    return `[[__FENCE_${idx}__]]`;
  });
  return { text, fences };
}

const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function isTableRow(line: string | undefined): boolean {
  if (!line) return false;
  const t = line.trim();
  return t.startsWith("|") && t.endsWith("|") && t.length > 1;
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((s) => s.trim());
}

function extractTables(md: string): { text: string; tables: string[] } {
  const lines = md.split("\n");
  const tables: string[] = [];
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const next = lines[i + 1];
    if (isTableRow(lines[i]) && next !== undefined && TABLE_SEPARATOR_RE.test(next)) {
      const header = parseTableRow(lines[i]);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && isTableRow(lines[j])) {
        rows.push(parseTableRow(lines[j]));
        j++;
      }
      out.push(`[[__TBL_${tables.length}__]]`);
      tables.push(renderTableAsPre(header, rows));
      i = j;
    } else {
      out.push(lines[i]);
      i++;
    }
  }
  return { text: out.join("\n"), tables };
}

function renderTableAsPre(header: string[], rows: string[][]): string {
  const cols = Math.max(header.length, ...rows.map((r) => r.length));
  const widths: number[] = [];
  for (let c = 0; c < cols; c++) {
    let w = (header[c] ?? "").length;
    for (const r of rows) w = Math.max(w, (r[c] ?? "").length);
    widths.push(w);
  }
  const fmt = (r: string[]) =>
    Array.from({ length: cols }, (_, c) => (r[c] ?? "").padEnd(widths[c]))
      .join("  ")
      .trimEnd();
  const text = [fmt(header), ...rows.map(fmt)].map(escapeHtmlText).join("\n");
  return `<pre>${text}</pre>`;
}

const TELEGRAM_MAX_LENGTH = 4096;
const PRE_OPEN = "<pre>";
const PRE_CLOSE = "</pre>";
const PRE_OVERHEAD = PRE_OPEN.length + PRE_CLOSE.length;

type RenderUnit = { kind: "line"; text: string } | { kind: "pre"; text: string };

function tokenizeHtml(html: string): RenderUnit[] {
  const units: RenderUnit[] = [];
  const lines = html.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const openIdx = line.indexOf(PRE_OPEN);
    const closeOnSame = openIdx >= 0 ? line.indexOf(PRE_CLOSE, openIdx) : -1;
    if (openIdx >= 0 && closeOnSame < 0) {
      let j = i + 1;
      while (j < lines.length && !lines[j].includes(PRE_CLOSE)) j++;
      if (j < lines.length) {
        units.push({ kind: "pre", text: lines.slice(i, j + 1).join("\n") });
        i = j + 1;
        continue;
      }
    }
    units.push({ kind: "line", text: line });
    i++;
  }
  return units;
}

function splitPreBlock(block: string, maxLen: number): string[] {
  const inner = block.replace(/^<pre>/, "").replace(/<\/pre>$/, "");
  const out: string[] = [];
  let current = "";
  for (const row of inner.split("\n")) {
    const candidate = current ? `${current}\n${row}` : row;
    if (candidate.length + PRE_OVERHEAD <= maxLen) {
      current = candidate;
      continue;
    }
    if (current) {
      out.push(`${PRE_OPEN}${current}${PRE_CLOSE}`);
      current = row;
      if (current.length + PRE_OVERHEAD <= maxLen) continue;
    }
    const sliceMax = Math.max(1, maxLen - PRE_OVERHEAD);
    let k = 0;
    while (k < row.length) {
      const piece = truncateUtf16Safe(row.slice(k), sliceMax);
      out.push(`${PRE_OPEN}${piece}${PRE_CLOSE}`);
      k += piece.length;
    }
    current = "";
  }
  if (current) out.push(`${PRE_OPEN}${current}${PRE_CLOSE}`);
  return out;
}

export function chunkHtml(html: string, maxLen: number = TELEGRAM_MAX_LENGTH): string[] {
  if (html.length <= maxLen) return [html];

  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current) {
      chunks.push(current);
      current = "";
    }
  };

  for (const unit of tokenizeHtml(html)) {
    const text = unit.text;
    const joinCost = current ? 1 : 0;

    if (current.length + text.length + joinCost <= maxLen) {
      current += (current ? "\n" : "") + text;
      continue;
    }

    flush();

    if (text.length <= maxLen) {
      current = text;
      continue;
    }

    if (unit.kind === "pre") {
      chunks.push(...splitPreBlock(text, maxLen));
    } else {
      chunks.push(...hardSplit(text, maxLen));
    }
  }

  flush();
  return chunks;
}

function hardSplit(text: string, maxLen: number): string[] {
  const out: string[] = [];
  let start = 0;
  while (text.length - start > maxLen) {
    let cut = start + maxLen;
    while (cut > start && !isSafeCut(text, start, cut)) cut--;
    if (cut === start) {
      cut = start + maxLen;
      const prev = text.charCodeAt(cut - 1);
      if (prev >= 0xd800 && prev <= 0xdbff && cut - 1 > start) cut--;
    }
    out.push(text.slice(start, cut));
    start = cut;
  }
  out.push(text.slice(start));
  return out;
}

const INLINE_TAG_RE = /<(\/?)(b|i|s|u|code|a)\b[^>]*>/g;

function cutSplitsOpenTag(text: string, start: number, i: number): boolean {
  const stack: string[] = [];
  for (const m of text.slice(start, i).matchAll(INLINE_TAG_RE)) {
    if (m[1] === "/") {
      const k = stack.lastIndexOf(m[2]);
      if (k >= 0) stack.splice(k, 1);
    } else {
      stack.push(m[2]);
    }
  }
  return stack.length > 0;
}

function isSafeCut(text: string, start: number, i: number): boolean {
  const prev = text.charCodeAt(i - 1);
  if (prev >= 0xd800 && prev <= 0xdbff) return false;

  const lt = text.lastIndexOf("<", i - 1);
  const gt = text.lastIndexOf(">", i - 1);
  if (lt > gt) return false;

  const amp = text.lastIndexOf("&", i - 1);
  if (amp >= 0) {
    const semi = text.indexOf(";", amp);
    if (semi < 0 || semi >= i) {
      const run = text.slice(amp + 1, i);
      if (/^[a-zA-Z0-9#]*$/.test(run)) return false;
    }
  }

  if (cutSplitsOpenTag(text, start, i)) return false;
  return true;
}

function isTelegramParseError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("can't parse entities");
}

export async function sendLongMessage(
  ctx: { reply: (text: string, options?: Record<string, unknown>) => Promise<unknown> },
  text: string,
  replyToMessageId?: number,
  format: "markdown" | "plain" = "markdown",
): Promise<void> {
  const html = format === "plain" ? escapeHtmlText(text) : markdownToTelegramHtml(text);
  let pendingThread =
    replyToMessageId !== undefined
      ? { reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true } }
      : undefined;
  for (const chunk of chunkHtml(html)) {
    if (chunk.trim() === "") continue;
    const thread = pendingThread;
    try {
      await ctx.reply(chunk, { parse_mode: "HTML", ...thread });
      pendingThread = undefined;
    } catch (err) {
      if (!isTelegramParseError(err)) throw err;
      console.error(
        "Telegram rejected HTML chunk; resending as plain text:",
        err instanceof Error ? err.message : String(err),
      );
      const plain = htmlChunkToPlainText(chunk);
      if (plain.trim() === "") continue;
      await ctx.reply(plain, thread);
      pendingThread = undefined;
    }
  }
}

function htmlChunkToPlainText(chunk: string): string {
  return chunk
    .replace(/<\/?(?:b|i|s|u|pre|code)>/g, "")
    .replace(/<a href="[^"]*">/g, "")
    .replace(/<\/a>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
