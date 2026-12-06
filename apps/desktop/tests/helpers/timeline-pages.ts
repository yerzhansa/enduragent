import {
  GetTimelinePageRpcParamsSchema,
  GetTimelinePageRpcResultSchema,
  type GetTimelinePageRpcResult,
  type TimelinePageItem,
  type TranscriptPageTurn,
} from "@enduragent/coach-contract";

export const EMPTY_TIMELINE_PAGE: GetTimelinePageRpcResult = Object.freeze({
  schemaVersion: 1,
  status: "page",
  items: [],
  reachedStart: true,
  reachedEnd: true,
});

export const DONE_CONVERSATION_MIGRATION = Object.freeze({ schemaVersion: 1, status: "done" });

export const EMPTY_CONVERSATION_HISTORY = Object.freeze({
  schemaVersion: 1,
  messages: 0,
  firstLocalDay: null,
});

export function timelineItemsOf(turns: readonly TranscriptPageTurn[]): TimelinePageItem[] {
  return turns.map((turn, index) => ({
    seq: index + 1,
    localDay: turn.completedAt.slice(0, 10),
    entry: { kind: "turn", ...turn },
  }));
}

export function timelinePageOf(
  items: readonly TimelinePageItem[],
  params: unknown,
  maxItems = Number.POSITIVE_INFINITY,
): GetTimelinePageRpcResult {
  const { anchor, limit } = GetTimelinePageRpcParamsSchema.parse(params);
  const size = Math.min(limit, maxItems);
  const at = (seq: number): number => items.findIndex((item) => item.seq === seq);
  let start: number;
  let end: number;
  if (anchor.kind === "latest") {
    end = items.length;
    start = Math.max(0, end - size);
  } else if (anchor.kind === "day") {
    const first = items.findIndex((item) => item.localDay >= anchor.localDay);
    start = first === -1 ? Math.max(0, items.length - size) : first;
    end = first === -1 ? items.length : Math.min(items.length, first + size);
  } else {
    const index = at(anchor.seq);
    if (index === -1) return { schemaVersion: 1, status: "restart-required" };
    start = anchor.kind === "before" ? Math.max(0, index - size) : index + 1;
    end = anchor.kind === "before" ? index : Math.min(items.length, index + 1 + size);
  }
  return GetTimelinePageRpcResultSchema.parse({
    schemaVersion: 1,
    status: "page",
    items: items.slice(start, end),
    reachedStart: start === 0,
    reachedEnd: end === items.length,
  });
}
