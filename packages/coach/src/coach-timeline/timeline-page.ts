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
import { pageEntryOf, type TimelineContentRecord } from "./records.js";

const ENCODER = new TextEncoder();
const RESTART_REQUIRED = { schemaVersion: 1, status: "restart-required" } as const;

export function byteLength(value: unknown): number {
  return ENCODER.encode(JSON.stringify(value)).byteLength;
}

export function fitByteBudget<T>(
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

export function itemOf(entry: CoachTimelineEntry): TimelinePageItem {
  const record = JSON.parse(entry.displayJson) as TimelineContentRecord | TimelineCardContentRecord;
  return {
    seq: entry.seq,
    localDay: entry.localDay,
    entry: isCardRecord(record) ? cardPageEntryOf(record) : pageEntryOf(record),
  };
}

function positionOf(entry: CoachTimelineEntry): CoachTimelinePosition {
  return { seq: entry.seq, occurredAtMs: entry.occurredAtMs };
}

async function readWindow(
  repository: CoachTimelineRepository,
  request: GetTimelinePageRpcParams,
): Promise<{ entries: CoachTimelineEntry[]; keep: "newest" | "oldest" } | null> {
  const { anchor, limit } = request;
  if (anchor.kind === "latest") {
    return { entries: await repository.readVisibleBefore(null, limit), keep: "newest" };
  }
  if (anchor.kind === "day") {
    const first = await repository.readFirstVisibleOnOrAfterDay(anchor.localDay);
    return first === undefined
      ? { entries: await repository.readVisibleBefore(null, limit), keep: "newest" }
      : { entries: await repository.readVisibleAfter(first, limit, true), keep: "oldest" };
  }
  const position = await repository.readPosition(anchor.seq);
  if (position === undefined) return null;
  return anchor.kind === "before"
    ? { entries: await repository.readVisibleBefore(position, limit), keep: "newest" }
    : { entries: await repository.readVisibleAfter(position, limit), keep: "oldest" };
}

export async function readTimelinePage(
  repository: CoachTimelineRepository,
  request: GetTimelinePageRpcParams,
): Promise<GetTimelinePageRpcResult> {
  const window = await readWindow(repository, request);
  if (window === null) return RESTART_REQUIRED;
  const items = window.entries.map((entry) => ({ entry, item: itemOf(entry) }));
  const envelope = byteLength({
    schemaVersion: 1,
    status: "page",
    items: [],
    reachedStart: false,
    reachedEnd: false,
  });
  const sizes = new Map(items.map(({ item }) => [item, byteLength(item)]));
  const selected = fitByteBudget(
    items,
    window.keep,
    (chosen) =>
      envelope +
      Math.max(0, chosen.length - 1) +
      chosen.reduce((total, { item }) => total + (sizes.get(item) ?? 0), 0),
    MAX_TIMELINE_PAGE_RESPONSE_BYTES,
  );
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
