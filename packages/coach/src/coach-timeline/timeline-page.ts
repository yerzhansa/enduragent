import {
  MAX_TIMELINE_PAGE_RESPONSE_BYTES,
  type GetTimelinePageRpcParams,
  type GetTimelinePageRpcResult,
  type TimelinePageItem,
} from "@enduragent/coach-contract";
import type {
  CoachTimelineEntry,
  CoachTimelinePosition,
  CoachTimelineRepository,
} from "@enduragent/kernel/store";
import { cardPageEntryOf, isCardRecord, type TimelineCardContentRecord } from "./card-records.js";
import { legacyResetOpeners, withoutLegacyResetOpener } from "./legacy-reset-opener.js";
import { pageEntryOf, supersededTurnEntryIds, type TimelineContentRecord } from "./records.js";

const ENCODER = new TextEncoder();
const RESTART_REQUIRED = { schemaVersion: 1, status: "restart-required" } as const;

function byteLength(value: unknown): number {
  return ENCODER.encode(JSON.stringify(value)).byteLength;
}

function fitByteBudget<T>(
  items: readonly T[],
  keep: "newest" | "oldest",
  measure: (selected: readonly T[]) => number,
  budget: number,
): T[] {
  let selected: T[] = [];
  const ordered = keep === "newest" ? [...items].reverse() : [...items];
  for (const item of ordered) {
    const next = keep === "newest" ? [item, ...selected] : [...selected, item];
    if (measure(next) > budget) {
      if (selected.length === 0) throw new Error("Timeline entry exceeds the response budget.");
      break;
    }
    selected = next;
  }
  return selected;
}

export function itemOf(
  entry: CoachTimelineEntry,
  resetOpeners: readonly string[] = [],
  retried = false,
): TimelinePageItem {
  const record = JSON.parse(entry.displayJson) as TimelineContentRecord | TimelineCardContentRecord;
  const page = isCardRecord(record) ? cardPageEntryOf(record) : pageEntryOf(record);
  const shown = retried && page.kind === "turn" ? { ...page, delivery: "retried" as const } : page;
  return {
    seq: entry.seq,
    localDay: entry.localDay,
    entry:
      entry.source === "migrated" && shown.kind === "turn"
        ? { ...shown, coachText: withoutLegacyResetOpener(shown.coachText, resetOpeners) }
        : shown,
  };
}

function positionOf(entry: CoachTimelineEntry): CoachTimelinePosition {
  return { seq: entry.seq, occurredAtMs: entry.occurredAtMs };
}

function outward<T>(items: readonly T[], split: number): T[] {
  const ranked: T[] = [];
  for (let step = 0; ranked.length < items.length; step += 1) {
    const newer = items[split + step];
    if (newer !== undefined) ranked.push(newer);
    const older = items[split - 1 - step];
    if (older !== undefined) ranked.push(older);
  }
  return ranked;
}

async function readWindow(
  repository: CoachTimelineRepository,
  request: GetTimelinePageRpcParams,
): Promise<{ entries: CoachTimelineEntry[]; split: number } | null> {
  const { anchor, limit } = request;
  const older = (entries: CoachTimelineEntry[]) => ({ entries, split: entries.length });
  if (anchor.kind === "latest") return older(await repository.readVisibleBefore(null, limit));
  if (anchor.kind === "day") {
    const first = await repository.readFirstVisibleOnOrAfterDay(anchor.localDay);
    return first === undefined
      ? older(await repository.readVisibleBefore(null, limit))
      : { entries: await repository.readVisibleAfter(first, limit, true), split: 0 };
  }
  const position = await repository.readPosition(anchor.seq);
  if (position === undefined) return null;
  if (anchor.kind === "before") return older(await repository.readVisibleBefore(position, limit));
  if (anchor.kind === "after") {
    return { entries: await repository.readVisibleAfter(position, limit), split: 0 };
  }
  const before = await repository.readVisibleBefore(position, limit - 1);
  const newer = limit - Math.min(before.length, Math.floor(limit / 2));
  const from = await repository.readVisibleAfter(position, newer, true);
  const kept = before.slice(Math.max(0, before.length - (limit - from.length)));
  return { entries: [...kept, ...from], split: kept.length };
}

export async function readTimelinePage(
  repository: CoachTimelineRepository,
  request: GetTimelinePageRpcParams,
): Promise<GetTimelinePageRpcResult> {
  const window = await readWindow(repository, request);
  if (window === null) return RESTART_REQUIRED;
  const resetOpeners = await legacyResetOpeners();
  const retried = await supersededTurnEntryIds(repository, window.entries);
  const items = window.entries.map((entry) => ({
    entry,
    item: itemOf(entry, resetOpeners, retried.has(entry.id)),
  }));
  const envelope = byteLength({
    schemaVersion: 1,
    status: "page",
    items: [],
    reachedStart: false,
    reachedEnd: false,
  });
  const sizes = new Map(items.map(({ item }) => [item, byteLength(item)]));
  const kept = new Set(
    fitByteBudget(
      outward(items, window.split),
      "oldest",
      (chosen) =>
        envelope +
        Math.max(0, chosen.length - 1) +
        chosen.reduce((total, { item }) => total + (sizes.get(item) ?? 0), 0),
      MAX_TIMELINE_PAGE_RESPONSE_BYTES,
    ),
  );
  const selected = items.filter((item) => kept.has(item));
  const first = selected[0]?.entry;
  const last = selected.at(-1)?.entry;
  const anchor = request.anchor;
  const anchorPosition =
    anchor.kind === "before" || anchor.kind === "after"
      ? await repository.readPosition(anchor.seq)
      : undefined;
  const reachedStart =
    first === undefined
      ? anchorPosition === undefined ||
        (await repository.readVisibleBefore(anchorPosition, 1)).length === 0
      : (await repository.readVisibleBefore(positionOf(first), 1)).length === 0;
  const reachedEnd =
    last === undefined
      ? anchorPosition === undefined ||
        (await repository.readVisibleAfter(anchorPosition, 1, anchor.kind === "before")).length ===
          0
      : (await repository.readVisibleAfter(positionOf(last), 1)).length === 0;
  return {
    schemaVersion: 1,
    status: "page",
    items: selected.map(({ item }) => item),
    reachedStart,
    reachedEnd,
  };
}
