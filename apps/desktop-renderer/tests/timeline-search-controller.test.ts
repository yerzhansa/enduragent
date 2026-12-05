import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SearchTimelineRpcParams,
  SearchTimelineRpcResult,
  TimelineSearchMatch,
} from "@enduragent/coach-contract";
import {
  createTimelineSearchController,
  type TimelineSearchView,
} from "../src/chat/timeline-search";

const match = (index: number): TimelineSearchMatch => ({
  seq: 100 + index,
  localDay: `1998-0${1 + Math.floor(index / 30)}-${String((index % 28) + 1).padStart(2, "0")}`,
});

function server(total: number, pageSize: number) {
  const requests: SearchTimelineRpcParams[] = [];
  const page = (from: number, to: number): SearchTimelineRpcResult => {
    const start = Math.max(0, from);
    const end = Math.min(total, to);
    return {
      schemaVersion: 1,
      status: "results",
      total,
      firstIndex: start,
      matches: Array.from({ length: Math.max(0, end - start) }, (_, offset) =>
        match(start + offset),
      ),
    };
  };
  const search = vi.fn(async (request: SearchTimelineRpcParams) => {
    requests.push(request);
    const cursor = request.cursor;
    if (cursor === undefined) return page(total - pageSize, total);
    if (cursor.kind === "earliest") return page(0, pageSize);
    const at = cursor.seq - 100;
    return cursor.kind === "before" ? page(at - pageSize, at) : page(at + 1, at + 1 + pageSize);
  });
  return { search, requests };
}

function harness(search: (request: SearchTimelineRpcParams) => Promise<SearchTimelineRpcResult>) {
  const views: TimelineSearchView[] = [];
  const revealed: number[] = [];
  const controller = createTimelineSearchController({
    search,
    reveal: (found) => revealed.push(found.seq),
    publish: (view) => views.push(view),
    delayMs: 200,
  });
  const last = () => views.at(-1);
  return { controller, views, revealed, last };
}

async function settle(): Promise<void> {
  await vi.runAllTimersAsync();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("timeline search controller", () => {
  it("waits for typing to pause, then selects the newest match and reveals it", async () => {
    const { search } = server(9, 50);
    const { controller, last, revealed } = harness(search);
    controller.open();
    controller.setQuery("long");
    controller.setQuery("long ri");
    expect(last()).toMatchObject({ open: true, status: "searching", terms: ["long", "ri"] });
    expect(search).not.toHaveBeenCalled();
    await settle();
    expect(search).toHaveBeenCalledOnce();
    expect(search).toHaveBeenCalledWith({ query: "long ri", limit: 50 });
    expect(last()).toMatchObject({ status: "ready", total: 9, index: 8, current: match(8) });
    expect(revealed).toEqual([108]);
  });

  it("moves older with previous and newer with next, wrapping at both ends", async () => {
    const { search } = server(3, 50);
    const { controller, last, revealed } = harness(search);
    controller.open();
    controller.setQuery("knee");
    await settle();
    controller.previous();
    await settle();
    expect(last()?.index).toBe(1);
    controller.previous();
    controller.previous();
    await settle();
    expect(last()?.index).toBe(2);
    controller.next();
    await settle();
    expect(last()?.index).toBe(0);
    expect(revealed).toEqual([102, 101, 100, 102, 100]);
    expect(search).toHaveBeenCalledOnce();
  });

  it("reads the page that holds a match outside the loaded ones", async () => {
    const { search, requests } = server(120, 50);
    const { controller, last } = harness(search);
    controller.open();
    controller.setQuery("ride");
    await settle();
    controller.next();
    await settle();
    expect(requests.at(-1)?.cursor).toEqual({ kind: "earliest" });
    expect(last()).toMatchObject({ index: 0, current: match(0) });
    controller.previous();
    await settle();
    expect(last()).toMatchObject({ index: 119, current: match(119) });
    for (let step = 0; step < 50; step += 1) controller.previous();
    await settle();
    expect(last()).toMatchObject({ index: 69, current: match(69) });
    expect(requests.at(-1)?.cursor).toEqual({ kind: "before", seq: match(70).seq });
  });

  it("ignores an answer for a query the athlete has already changed", async () => {
    let release: (value: SearchTimelineRpcResult) => void = () => {};
    const slow = vi.fn(
      (request: SearchTimelineRpcParams) =>
        new Promise<SearchTimelineRpcResult>((resolve) => {
          if (request.query === "old") release = resolve;
          else
            resolve({
              schemaVersion: 1,
              status: "results",
              total: 1,
              firstIndex: 0,
              matches: [match(0)],
            });
        }),
    );
    const { controller, last } = harness(slow);
    controller.open();
    controller.setQuery("old");
    await settle();
    controller.setQuery("new");
    await settle();
    release({ schemaVersion: 1, status: "results", total: 7, firstIndex: 6, matches: [match(6)] });
    await settle();
    expect(last()).toMatchObject({ query: "new", total: 1, current: match(0) });
  });

  it("searches again from the newest page when the server asks for a restart", async () => {
    const { search: fresh } = server(4, 50);
    const search = vi
      .fn<(request: SearchTimelineRpcParams) => Promise<SearchTimelineRpcResult>>()
      .mockResolvedValueOnce({
        schemaVersion: 1,
        status: "results",
        total: 80,
        firstIndex: 30,
        matches: Array.from({ length: 50 }, (_, offset) => match(30 + offset)),
      })
      .mockResolvedValueOnce({ schemaVersion: 1, status: "restart-required" })
      .mockImplementation(fresh);
    const { controller, last } = harness(search);
    controller.open();
    controller.setQuery("tempo");
    await settle();
    controller.next();
    await settle();
    expect(last()).toMatchObject({ status: "ready", total: 4, index: 3, current: match(3) });
  });

  it("says the search failed, clears for an empty query and resets on close", async () => {
    const failing = vi.fn(async () => {
      throw new Error("daemon unavailable");
    });
    const { controller, last } = harness(failing);
    controller.open();
    controller.setQuery("knee");
    await settle();
    expect(last()).toMatchObject({ status: "failed" });
    controller.setQuery("  ?! ");
    expect(last()).toMatchObject({ status: "idle", terms: [], total: 0 });
    controller.close();
    expect(last()).toMatchObject({ open: false, query: "", status: "idle", current: null });
  });
});
