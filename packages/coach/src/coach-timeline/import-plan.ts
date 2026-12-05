import type { TranscriptDecisionRecord, TranscriptTurnRecord } from "@enduragent/core";
import { estimateMessagesTokens, SUMMARY_PREFIX } from "@enduragent/engine";
import type { CoachTimelineEntryDraft } from "@enduragent/kernel/store";
import {
  decisionModelLines,
  localDayFormatter,
  messagesOf,
  modelColumns,
  parseSessionLine,
  turnModelLines,
  type SessionLine,
} from "./model-lines.js";
import {
  entryIdOf,
  entryKindOf,
  foldDecision,
  occurredAtOf,
  parseTimelineRecord,
  turnEntryId,
  type TimelineRecord,
} from "./records.js";

export class TimelineImportError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`coach timeline import failed: ${code}`);
    this.name = "TimelineImportError";
    this.code = code;
  }
}

export interface ParsedTranscript {
  readonly records: readonly TimelineRecord[];
  readonly quarantined: number;
}

export interface ImportedTurn {
  readonly id: string;
  readonly record: TranscriptTurnRecord;
}

export interface ImportPlan {
  readonly drafts: CoachTimelineEntryDraft[];
  readonly turns: readonly ImportedTurn[];
  readonly boundaryIds: ReadonlySet<string>;
  readonly originIndex: number;
  readonly flushedThroughIndex: number;
  readonly carried: {
    readonly text: string;
    readonly firstIndex: number;
    readonly lastIndex: number;
  } | null;
}

const MAX_EPISODE_CHARS = 4_000;

export function parseTranscript(text: string): ParsedTranscript {
  const records: TimelineRecord[] = [];
  let quarantined = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const record = parseTimelineRecord(line);
    if (record === null) quarantined += 1;
    else records.push(record);
  }
  return { records, quarantined };
}

export function parseSessionText(text: string | null): SessionLine[] {
  if (text === null) return [];
  return text.split("\n").flatMap((line) => {
    if (line.trim() === "") return [];
    const parsed = parseSessionLine(line);
    return parsed === null ? [] : [parsed];
  });
}

function lastIndexWhere<T>(items: readonly T[], test: (item: T, index: number) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item !== undefined && test(item, index)) return index;
  }
  return -1;
}

function isTurn(record: TimelineRecord): record is TranscriptTurnRecord {
  return record.kind === "turn-completed" || record.kind === "turn-interrupted";
}

function decisionKeyOwner(key: string): {
  decisionId: string;
  part: "requested" | "result" | "continuation";
} {
  const [decisionId = "", part = ""] = key.split(":");
  if (part === "athlete" || part === "request") return { decisionId, part: "requested" };
  if (part === "result") return { decisionId, part: "result" };
  return { decisionId, part: "continuation" };
}

function sessionModel(session: readonly SessionLine[]) {
  const first = session[0];
  const summary =
    first?.role === "system" &&
    typeof first.content === "string" &&
    first.content.startsWith(SUMMARY_PREFIX)
      ? first.content.slice(SUMMARY_PREFIX.length).trim()
      : null;
  const pairs: { user: SessionLine; assistant: SessionLine }[] = [];
  const decisionLines = new Map<string, SessionLine[]>();
  for (let index = 0; index < session.length; index += 1) {
    const line = session[index];
    if (line === undefined) continue;
    if (line.decisionKey !== undefined) {
      const owner = decisionKeyOwner(line.decisionKey);
      const key = `${owner.decisionId}:${owner.part}`;
      decisionLines.set(key, [...(decisionLines.get(key) ?? []), line]);
      continue;
    }
    const next = session[index + 1];
    if (line.role === "user" && next?.role === "assistant" && next.decisionKey === undefined) {
      pairs.push({ user: line, assistant: next });
      index += 1;
    }
  }
  return { summary, pairs, decisionLines };
}

function pairMatches(
  record: TranscriptTurnRecord,
  user: SessionLine,
  assistant: SessionLine,
): boolean {
  return (
    record.athleteText !== "" &&
    typeof user.content === "string" &&
    user.content.startsWith(record.athleteText) &&
    assistant.content === record.coachText
  );
}

function matchesAt(
  turns: readonly { readonly record: TranscriptTurnRecord }[],
  candidate: number,
  user: SessionLine,
  assistant: SessionLine,
): boolean {
  const turn = turns[candidate];
  return turn !== undefined && pairMatches(turn.record, user, assistant);
}

function matchTurns(
  turns: readonly { readonly index: number; readonly record: TranscriptTurnRecord }[],
  pairs: readonly { user: SessionLine; assistant: SessionLine }[],
): { matched: Map<number, SessionLine[]>; oldestMatched: number | null } {
  const matched = new Map<number, SessionLine[]>();
  let oldestMatched: number | null = null;
  let turn = turns.length - 1;
  for (let pair = pairs.length - 1; pair >= 0; pair -= 1) {
    const current = pairs[pair];
    if (current === undefined) break;
    const { user, assistant } = current;
    let candidate = turn;
    while (candidate >= 0 && !matchesAt(turns, candidate, user, assistant)) candidate -= 1;
    if (candidate < 0) break;
    const index = turns[candidate]?.index;
    if (index === undefined) break;
    matched.set(index, [user, assistant]);
    oldestMatched = index;
    turn = candidate - 1;
  }
  return { matched, oldestMatched };
}

export function buildImportPlan(input: {
  readonly transcript: ParsedTranscript;
  readonly session: readonly SessionLine[];
  readonly flushPendingResetIds: readonly string[];
  readonly timezone: string;
  readonly modelScope: boolean;
}): ImportPlan {
  const records = input.transcript.records;
  const localDay = localDayFormatter(input.timezone);
  const lastBoundary = lastIndexWhere(records, (record) => record.kind === "conversation-boundary");
  const originIndex = lastBoundary + 1;
  const { summary, pairs, decisionLines } = sessionModel(input.session);
  const currentTurns = records
    .map((record, index) => ({ record, index }))
    .filter(
      (item): item is { record: TranscriptTurnRecord; index: number } =>
        item.index >= originIndex && isTurn(item.record),
    );
  const { matched, oldestMatched } = input.modelScope
    ? matchTurns(currentTurns, pairs)
    : { matched: new Map<number, SessionLine[]>(), oldestMatched: null };
  const decisions = new Map<string, TranscriptDecisionRecord[]>();
  const ids = new Set<string>();
  const attempts = new Map<string, number>();
  const turns: ImportedTurn[] = [];
  const drafts = records.map((record, index): CoachTimelineEntryDraft => {
    let id: string;
    if (isTurn(record)) {
      const attempt = (attempts.get(record.turnId) ?? 0) + 1;
      attempts.set(record.turnId, attempt);
      id = turnEntryId(record.turnId, attempt);
      turns.push({ id, record });
    } else {
      id = entryIdOf(record);
    }
    if (ids.has(id)) throw new TimelineImportError("duplicate_entry_id");
    ids.add(id);
    let lines: SessionLine[] | null = null;
    if (
      record.kind !== "conversation-boundary" &&
      record.kind !== "turn-completed" &&
      record.kind !== "turn-interrupted"
    ) {
      const history = [...(decisions.get(record.decisionId) ?? []), record];
      decisions.set(record.decisionId, history);
      if (input.modelScope && index >= originIndex) {
        const part =
          record.kind === "decision-requested"
            ? "requested"
            : record.kind === "decision-skipped"
              ? "result"
              : record.kind === "decision-continuation-completed"
                ? "continuation"
                : null;
        const fromSession =
          part === null
            ? undefined
            : record.kind === "decision-continuation-completed"
              ? [
                  ...(decisionLines.get(`${record.decisionId}:result`) ?? []),
                  ...(decisionLines.get(`${record.decisionId}:continuation`) ?? []),
                ]
              : decisionLines.get(`${record.decisionId}:${part}`);
        lines =
          fromSession !== undefined && fromSession.length > 0
            ? fromSession
            : decisionModelLines(record, foldDecision(history.slice(0, -1)));
      }
    } else if (isTurn(record) && input.modelScope && index >= originIndex) {
      lines =
        matched.get(index) ??
        (record.athleteText === ""
          ? null
          : turnModelLines(record.athleteText, record.coachText, undefined, record.completedAt));
    }
    const occurredAtMs = Date.parse(occurredAtOf(record));
    return {
      id,
      kind: entryKindOf(record),
      occurredAtMs,
      localDay: localDay(occurredAtMs),
      displayJson: JSON.stringify(record),
      ...modelColumns(lines),
      source: "migrated",
    };
  });
  const flushPendingIndex = records.findIndex(
    (record) =>
      record.kind === "conversation-boundary" &&
      input.flushPendingResetIds.includes(record.resetId),
  );
  const flushedThroughIndex =
    flushPendingIndex === -1
      ? originIndex - 1
      : lastIndexWhere(
          records,
          (record, index) => index < flushPendingIndex && record.kind === "conversation-boundary",
        );
  const carriedText = summary !== null && summary.length <= MAX_EPISODE_CHARS ? summary : null;
  const carried =
    input.modelScope &&
    carriedText !== null &&
    carriedText !== "" &&
    oldestMatched !== null &&
    oldestMatched > originIndex
      ? { text: carriedText, firstIndex: originIndex, lastIndex: oldestMatched - 1 }
      : null;
  return {
    drafts,
    turns,
    boundaryIds: new Set(
      records.flatMap((record) =>
        record.kind === "conversation-boundary" ? [record.resetId] : [],
      ),
    ),
    originIndex,
    flushedThroughIndex,
    carried,
  };
}

export function estimateTextTokens(text: string): number {
  return estimateMessagesTokens(messagesOf([{ role: "system", content: text, ts: "" }]));
}
