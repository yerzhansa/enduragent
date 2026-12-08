import type {
  GetTimelinePageRpcParams,
  GetTimelinePageRpcResult,
  TimelinePageItem,
  TranscriptPageEntry,
} from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import {
  TIMELINE_PAGE_LIMIT,
  createTranscriptHydrator,
  mergeHydratedMessages,
  type TranscriptHydrationSnapshot,
} from "../src/chat/hydration";
import type { ChatTranscriptMessage } from "../src/turn-state";

type TurnEntry = Extract<TranscriptPageEntry, { readonly kind: "turn" }>;

function turn(turnId: string, patch: Partial<TurnEntry> = {}): TurnEntry {
  return {
    kind: "turn",
    turnId,
    completedAt: "2001-01-01T00:00:00.000Z",
    athleteText: `Athlete ${turnId}`,
    coachText: `Coach ${turnId}`,
    ...patch,
  };
}

function item(seq: number, entry: TranscriptPageEntry): TimelinePageItem {
  return { seq, localDay: "2001-01-01", entry };
}

function page(
  items: readonly TimelinePageItem[],
  reachedStart: boolean,
  reachedEnd = true,
): GetTimelinePageRpcResult {
  return { schemaVersion: 1, status: "page", items: [...items], reachedStart, reachedEnd };
}

function newer(items: readonly TimelinePageItem[], reachedEnd: boolean): GetTimelinePageRpcResult {
  return { schemaVersion: 1, status: "page", items: [...items], reachedStart: false, reachedEnd };
}

const RESTART: GetTimelinePageRpcResult = { schemaVersion: 1, status: "restart-required" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

function subject(
  readPage: (request: GetTimelinePageRpcParams) => Promise<GetTimelinePageRpcResult>,
) {
  const snapshots: TranscriptHydrationSnapshot[] = [];
  const hydrator = createTranscriptHydrator({
    readPage,
    onChange: (snapshot) => snapshots.push(snapshot),
  });
  return { hydrator, snapshots, last: () => snapshots.at(-1)! };
}

function seqs(snapshot: TranscriptHydrationSnapshot): readonly number[] {
  return snapshot.items.map((entry) => entry.seq);
}

function anchors(readPage: { readonly mock: { readonly calls: readonly unknown[][] } }) {
  return readPage.mock.calls.map(([request]) => (request as GetTimelinePageRpcParams).anchor);
}

describe("coach timeline hydration", () => {
  it("hydrates decision entries as the original athlete message and completed Coach response", async () => {
    const decision = {
      decisionId: "decision-1",
      chatId: "desktop",
      messageId: "message-1",
      question: "Choose tomorrow’s priority.",
      status: "unanswered" as const,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tomorrow keeps tempo.",
        },
      ],
    };
    const { hydrator, last } = subject(async () =>
      page(
        [
          item(1, {
            kind: "decision-requested",
            recordedAt: "2001-01-01T00:00:00.000Z",
            athleteText: "What should I do tomorrow?",
            decision,
          }),
          item(2, {
            kind: "decision-answered",
            recordedAt: "2001-01-01T00:01:00.000Z",
            decisionId: "decision-1",
            answer: { kind: "option", optionId: "recovery" },
            consequence: "Tomorrow becomes a recovery day.",
            continuationId: "continuation-1",
          }),
          item(3, {
            kind: "decision-continuation-completed",
            recordedAt: "2001-01-01T00:02:00.000Z",
            completedAt: "2001-01-01T00:02:00.000Z",
            decisionId: "decision-1",
            continuationId: "continuation-1",
            turnId: "turn-1",
            coachText: "We’ll keep tomorrow easy.",
          }),
        ],
        true,
      ),
    );

    await hydrator.start();

    expect(last().entries).toHaveLength(3);
    expect(mergeHydratedMessages([], last().entries)).toMatchObject([
      { role: "athlete", text: "What should I do tomorrow?", historical: true },
      { role: "coach", text: "We’ll keep tomorrow easy.", historical: true },
    ]);
  });

  it("reads the latest bounded page first", async () => {
    const readPage = vi.fn(async () =>
      page([item(3, turn("turn-3")), item(4, turn("turn-4"))], false),
    );
    const { hydrator, last } = subject(readPage);

    await hydrator.start();

    expect(readPage).toHaveBeenCalledWith({
      anchor: { kind: "latest" },
      limit: TIMELINE_PAGE_LIMIT,
    });
    expect(last()).toMatchObject({
      status: "ready",
      reachedStart: false,
      revision: 1,
      change: "initial",
    });
    expect(seqs(last())).toEqual([3, 4]);
  });

  it("asks for the page before the oldest loaded entry and prepends it", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(3, turn("turn-3")), item(4, turn("turn-4"))], false))
      .mockResolvedValueOnce(page([item(1, turn("turn-1")), item(2, turn("turn-2"))], true));
    const { hydrator, last } = subject(readPage);

    await hydrator.start();
    const newer = last().items;
    await hydrator.loadEarlier();

    expect(readPage.mock.calls[1]?.[0]).toEqual({
      anchor: { kind: "before", seq: 3 },
      limit: TIMELINE_PAGE_LIMIT,
    });
    expect(seqs(last())).toEqual([1, 2, 3, 4]);
    expect(last().items[2]).toBe(newer[0]);
    expect(last().items[3]).toBe(newer[1]);
    expect(last()).toMatchObject({ reachedStart: true, change: "prepend" });
  });

  it("stops asking for earlier pages once the first entry is loaded", async () => {
    const readPage = vi.fn(async () => page([item(1, turn("turn-1"))], true));
    const { hydrator } = subject(readPage);

    await hydrator.start();
    await hydrator.loadEarlier();

    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it("drops entries a later page repeats and shows only the newest retry attempt", async () => {
    const interrupted = turn("turn-recovered", { coachText: "Partial", delivery: "interrupted" });
    const recovered = turn("turn-recovered", {
      completedAt: "2001-01-01T00:01:00.000Z",
      coachText: "Recovered",
    });
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(2, recovered), item(3, turn("turn-later"))], false))
      .mockResolvedValueOnce(page([item(1, interrupted), item(2, recovered)], true));
    const { hydrator, last } = subject(readPage);

    await hydrator.start();
    await hydrator.loadEarlier();

    expect(seqs(last())).toEqual([1, 2, 3]);
    expect(mergeHydratedMessages([], last().entries).map(({ id, text }) => [id, text])).toEqual([
      ["history:athlete:turn-recovered", "Athlete turn-recovered"],
      ["history:coach:turn-recovered:attempt:2", "Recovered"],
      ["history:athlete:turn-later", "Athlete turn-later"],
      ["history:coach:turn-later", "Coach turn-later"],
    ]);
  });

  it("hides a stopped attempt the Coach marks as retried, even on an earlier page", async () => {
    const stopped = turn("turn-recovered", { coachText: "Partial", delivery: "retried" });
    const recovered = turn("turn-recovered", {
      completedAt: "2001-01-01T00:01:00.000Z",
      coachText: "Recovered",
    });
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(2, recovered), item(3, turn("turn-later"))], false))
      .mockResolvedValueOnce(page([item(1, stopped)], true));
    const { hydrator, last } = subject(readPage);

    await hydrator.start();
    await hydrator.loadEarlier();

    expect(seqs(last())).toEqual([1, 2, 3]);
    expect(mergeHydratedMessages([], last().entries).map(({ id, text }) => [id, text])).toEqual([
      ["history:athlete:turn-recovered", "Athlete turn-recovered"],
      ["history:coach:turn-recovered:attempt:2", "Recovered"],
      ["history:athlete:turn-later", "Athlete turn-later"],
      ["history:coach:turn-later", "Coach turn-later"],
    ]);
  });

  it("keeps a stopped reply when the only later attempt of its turn saved no text", () => {
    const stopped = turn("turn-stopped", { coachText: "Partial", delivery: "interrupted" });
    const blank = turn("turn-stopped", {
      completedAt: "2001-01-01T00:01:00.000Z",
      coachText: "",
      delivery: "interrupted",
    });

    expect(mergeHydratedMessages([], [stopped, blank]).map(({ id, text }) => [id, text])).toEqual([
      ["history:athlete:turn-stopped", "Athlete turn-stopped"],
      ["history:coach:turn-stopped", "Partial"],
      ["history:coach:turn-stopped:attempt:2", ""],
    ]);
  });

  it("deduplicates a hydrated turn against live rows by turn identity", () => {
    const live: readonly ChatTranscriptMessage[] = [
      {
        id: "message-1",
        turnId: "turn-2",
        role: "athlete",
        text: "Live athlete",
        delivery: "complete",
      },
      {
        id: "message-2",
        turnId: "turn-2",
        role: "coach",
        text: "Live coach",
        delivery: "complete",
      },
    ];

    const merged = mergeHydratedMessages(live, [turn("turn-1"), turn("turn-2")]);

    expect(merged.map(({ id }) => id)).toEqual([
      "history:athlete:turn-1",
      "history:coach:turn-1",
      "message-1",
      "message-2",
    ]);
    expect(merged.slice(2)).toEqual(live);
  });

  it("restores an interrupted coach response after relaunch", () => {
    expect(mergeHydratedMessages([], [turn("turn-stopped", { delivery: "interrupted" })])).toEqual([
      {
        id: "history:athlete:turn-stopped",
        turnId: "turn-stopped",
        role: "athlete",
        text: "Athlete turn-stopped",
        delivery: "complete",
        historical: true,
      },
      {
        id: "history:coach:turn-stopped",
        turnId: "turn-stopped",
        role: "coach",
        text: "Coach turn-stopped",
        delivery: "interrupted",
        historical: true,
      },
    ]);
  });

  it("does not restore an empty athlete row for an interrupted decision continuation", () => {
    expect(
      mergeHydratedMessages(
        [],
        [turn("turn-decision-stopped", { athleteText: "", delivery: "interrupted" })],
      ),
    ).toEqual([
      {
        id: "history:coach:turn-decision-stopped",
        turnId: "turn-decision-stopped",
        role: "coach",
        text: "Coach turn-decision-stopped",
        delivery: "interrupted",
        historical: true,
      },
    ]);
  });

  it("restores sent attachment cards on the athlete message after relaunch", () => {
    const attached = turn("turn-attached", {
      attachments: [
        {
          attachmentId: "attachment-1",
          displayName: "training-notes.txt",
          kind: "document",
          extension: "txt",
        },
      ],
    });

    expect(mergeHydratedMessages([], [attached])).toMatchObject([
      {
        id: "history:athlete:turn-attached",
        role: "athlete",
        historical: true,
        attachments: attached.attachments,
      },
      { id: "history:coach:turn-attached", role: "coach", historical: true },
    ]);
  });

  it("clears a stale page and reads the latest page once after a restart signal", async () => {
    const recovery = deferred<GetTimelinePageRpcResult>();
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(3, turn("turn-3")), item(4, turn("turn-4"))], false))
      .mockResolvedValueOnce(RESTART)
      .mockImplementationOnce(() => recovery.promise);
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const loading = hydrator.loadEarlier();
    await vi.waitFor(() => {
      expect(last()).toMatchObject({ items: [], status: "loading", change: "clear" });
    });
    expect(readPage).toHaveBeenCalledTimes(3);
    expect(readPage.mock.calls[2]?.[0]).toMatchObject({ anchor: { kind: "latest" } });

    recovery.resolve(page([item(8, turn("turn-8"))], true));
    await loading;

    expect(seqs(last())).toEqual([8]);
    expect(last()).toMatchObject({ status: "ready", change: "initial" });
  });

  it("does not loop when the latest page also asks for a restart", async () => {
    const readPage = vi.fn(async () => RESTART);
    const { hydrator, last } = subject(readPage);

    await hydrator.start();

    expect(readPage).toHaveBeenCalledTimes(2);
    expect(last()).toMatchObject({ status: "failed", items: [] });
  });

  it("shows the failed state when reading a page throws before it returns a promise", async () => {
    const readPage = vi.fn((): Promise<GetTimelinePageRpcResult> => {
      throw new Error("internal detail");
    });
    const { hydrator, last } = subject(readPage);

    await expect(hydrator.start()).resolves.toBeUndefined();

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ status: "failed", items: [] });
  });

  it("retries the latest page after the restart read fails", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(2, turn("turn-2"))], false))
      .mockResolvedValueOnce(RESTART)
      .mockRejectedValueOnce(new Error("internal detail"))
      .mockResolvedValueOnce(page([item(8, turn("turn-8"))], true));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    await hydrator.loadEarlier();
    expect(last()).toMatchObject({ status: "failed", items: [] });

    await hydrator.retry();

    expect(readPage.mock.calls[3]?.[0]).toMatchObject({ anchor: { kind: "latest" } });
    expect(seqs(last())).toEqual([8]);
    expect(last().status).toBe("ready");
  });

  it("keeps an earlier-page failure non-fatal and retries only that page", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(5, turn("turn-5"))], false))
      .mockRejectedValueOnce(new Error("internal detail"))
      .mockResolvedValueOnce(page([item(4, turn("turn-4"))], true));
    const { hydrator, last } = subject(readPage);

    await hydrator.start();
    await hydrator.loadEarlier();
    expect(last()).toMatchObject({ status: "failed" });
    expect(seqs(last())).toEqual([5]);

    await hydrator.retry();

    expect(readPage.mock.calls[2]?.[0]).toMatchObject({ anchor: { kind: "before", seq: 5 } });
    expect(seqs(last())).toEqual([4, 5]);
    expect(last().status).toBe("ready");
  });

  it("reloads from the latest page and ignores a page still in flight", async () => {
    const stale = deferred<GetTimelinePageRpcResult>();
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(5, turn("turn-5"))], false))
      .mockImplementationOnce(() => stale.promise)
      .mockResolvedValueOnce(page([item(9, turn("turn-9"))], true));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const earlier = hydrator.loadEarlier();
    await hydrator.reload();
    stale.resolve(page([item(4, turn("turn-4"))], true));
    await earlier;

    expect(readPage.mock.calls[2]?.[0]).toMatchObject({ anchor: { kind: "latest" } });
    expect(seqs(last())).toEqual([9]);
    expect(last()).toMatchObject({ status: "ready", change: "initial" });
  });

  it("replaces the loaded entries with the window around a search match, superseding a page in flight", async () => {
    const stale = deferred<GetTimelinePageRpcResult>();
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(50, turn("turn-50"))], false))
      .mockImplementationOnce(() => stale.promise)
      .mockResolvedValueOnce(
        page([item(7, turn("turn-7")), item(8, turn("turn-8"))], false, false),
      );
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const earlier = hydrator.loadEarlier();
    await hydrator.loadWindow({ kind: "around", seq: 8 });
    stale.resolve(page([item(49, turn("turn-49"))], true));
    await earlier;

    expect(readPage.mock.calls[2]?.[0]).toEqual({
      anchor: { kind: "around", seq: 8 },
      limit: TIMELINE_PAGE_LIMIT,
    });
    expect(seqs(last())).toEqual([7, 8]);
    expect(last()).toMatchObject({
      status: "ready",
      reachedStart: false,
      reachedEnd: false,
      change: "window",
    });
  });

  it("appends the page after the newest loaded entry until it reaches the latest", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(7, turn("turn-7"))], false, false))
      .mockResolvedValueOnce(page([item(8, turn("turn-8")), item(9, turn("turn-9"))], true));
    const { hydrator, last } = subject(readPage);
    await hydrator.loadWindow({ kind: "day", localDay: "2001-01-01" });

    await hydrator.loadLater();
    await hydrator.loadLater();

    expect(readPage).toHaveBeenCalledTimes(2);
    expect(readPage.mock.calls[1]?.[0]).toEqual({
      anchor: { kind: "after", seq: 7 },
      limit: TIMELINE_PAGE_LIMIT,
    });
    expect(seqs(last())).toEqual([7, 8, 9]);
    expect(last()).toMatchObject({ reachedStart: false, reachedEnd: true, change: "append" });
  });

  it("retries a failed window rather than the latest page", async () => {
    const readPage = vi
      .fn()
      .mockRejectedValueOnce(new Error("internal detail"))
      .mockResolvedValueOnce(page([item(3, turn("turn-3"))], true, false));
    const { hydrator, last } = subject(readPage);

    await hydrator.loadWindow({ kind: "around", seq: 3 });
    expect(last()).toMatchObject({ status: "failed" });
    await hydrator.retry();

    expect(readPage.mock.calls[1]?.[0]).toMatchObject({ anchor: { kind: "around", seq: 3 } });
    expect(last()).toMatchObject({ status: "ready", change: "window", reachedEnd: false });
  });

  it("appends entries recorded after the newest loaded entry without a loading state", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(3, turn("turn-3")), item(4, turn("turn-4"))], false))
      .mockResolvedValueOnce(newer([item(5, turn("turn-5"))], true));
    const { hydrator, snapshots, last } = subject(readPage);
    await hydrator.start();
    const before = snapshots.length;

    await hydrator.loadNewer();

    expect(readPage.mock.calls[1]?.[0]).toEqual({
      anchor: { kind: "after", seq: 4 },
      limit: TIMELINE_PAGE_LIMIT,
    });
    expect(snapshots.slice(before).map(({ status }) => status)).toEqual(["ready"]);
    expect(seqs(last())).toEqual([3, 4, 5]);
    expect(last()).toMatchObject({ reachedStart: false, change: "newer" });
  });

  it("keeps reading newer pages until the daemon reports the end", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(4, turn("turn-4"))], true))
      .mockResolvedValueOnce(newer([item(5, turn("turn-5"))], false))
      .mockResolvedValueOnce(newer([item(6, turn("turn-6"))], true));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    await hydrator.loadNewer();

    expect(readPage).toHaveBeenCalledTimes(3);
    expect(readPage.mock.calls[2]?.[0]).toMatchObject({ anchor: { kind: "after", seq: 5 } });
    expect(seqs(last())).toEqual([4, 5, 6]);
    expect(last()).toMatchObject({ reachedStart: true, status: "ready" });
  });

  it("keeps the loaded timeline ready when a newer page fails", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(4, turn("turn-4"))], true))
      .mockRejectedValueOnce(new Error("internal detail"));
    const { hydrator, snapshots, last } = subject(readPage);
    await hydrator.start();
    const before = snapshots.length;

    await hydrator.loadNewer();
    await hydrator.retry();

    expect(snapshots.length).toBe(before);
    expect(last()).toMatchObject({ status: "ready" });
    expect(seqs(last())).toEqual([4]);
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it("reads the latest page when the timeline was empty", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([], true))
      .mockResolvedValueOnce(page([item(1, turn("turn-1"))], true));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    await hydrator.loadNewer();

    expect(readPage.mock.calls[1]?.[0]).toMatchObject({ anchor: { kind: "latest" } });
    expect(seqs(last())).toEqual([1]);
    expect(last()).toMatchObject({ reachedStart: true, change: "newer" });
  });

  it("waits for an earlier page in flight before reading newer entries", async () => {
    const earlierPage = deferred<GetTimelinePageRpcResult>();
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(4, turn("turn-4"))], false))
      .mockImplementationOnce(() => earlierPage.promise)
      .mockResolvedValueOnce(newer([item(5, turn("turn-5"))], true));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const earlier = hydrator.loadEarlier();
    const later = hydrator.loadNewer();
    earlierPage.resolve(page([item(3, turn("turn-3"))], true));
    await Promise.all([earlier, later]);

    expect(readPage.mock.calls[2]?.[0]).toMatchObject({ anchor: { kind: "after", seq: 4 } });
    expect(seqs(last())).toEqual([3, 4, 5]);
  });

  it("does not read newer entries while the timeline shows a failure", async () => {
    const readPage = vi.fn().mockRejectedValueOnce(new Error("internal detail"));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    await hydrator.loadNewer();

    expect(last()).toMatchObject({ status: "failed" });
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it("does not append newer entries while a past window is shown", async () => {
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(50, turn("turn-50"))], false))
      .mockResolvedValueOnce(
        page([item(7, turn("turn-7")), item(8, turn("turn-8"))], false, false),
      );
    const { hydrator, last } = subject(readPage);
    await hydrator.start();
    await hydrator.loadWindow({ kind: "around", seq: 8 });

    await hydrator.loadNewer();

    expect(readPage).toHaveBeenCalledTimes(2);
    expect(seqs(last())).toEqual([7, 8]);
    expect(last()).toMatchObject({ status: "ready", reachedEnd: false });
  });

  it("starts the earlier page when the ready publish asks for it", async () => {
    const readPage = vi.fn(async (request: GetTimelinePageRpcParams) =>
      request.anchor.kind === "before"
        ? page([item(3, turn("turn-3"))], true)
        : page([item(4, turn("turn-4"))], false),
    );
    const snapshots: TranscriptHydrationSnapshot[] = [];
    const earlier: Promise<void>[] = [];
    const hydrator = createTranscriptHydrator({
      readPage,
      onChange: (snapshot) => {
        snapshots.push(snapshot);
        if (snapshot.status === "ready" && !snapshot.reachedStart) {
          earlier.push(hydrator.loadEarlier());
        }
      },
    });

    await hydrator.start();
    await Promise.all(earlier);

    expect(anchors(readPage)).toEqual([{ kind: "latest" }, { kind: "before", seq: 4 }]);
    expect(seqs(snapshots.at(-1)!)).toEqual([3, 4]);
  });

  it("reads the earlier page asked for while the quiet poll reads newer entries", async () => {
    const poll = deferred<GetTimelinePageRpcResult>();
    const readPage = vi.fn(async (request: GetTimelinePageRpcParams) => {
      if (request.anchor.kind === "after") return poll.promise;
      return request.anchor.kind === "before"
        ? page([item(3, turn("turn-3"))], true)
        : page([item(4, turn("turn-4"))], false);
    });
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const polling = hydrator.loadNewer();
    const earlier = hydrator.loadEarlier();
    poll.resolve(newer([], true));
    await Promise.all([polling, earlier]);

    expect(anchors(readPage)).toEqual([
      { kind: "latest" },
      { kind: "after", seq: 4 },
      { kind: "before", seq: 4 },
    ]);
    expect(seqs(last())).toEqual([3, 4]);
    expect(last()).toMatchObject({ status: "ready", reachedStart: true, change: "prepend" });
  });

  it("reads the earlier page after a poll that reads several newer pages", async () => {
    const readPage = vi.fn(async (request: GetTimelinePageRpcParams) => {
      if (request.anchor.kind === "before") return page([item(3, turn("turn-3"))], true);
      if (request.anchor.kind === "after") {
        return request.anchor.seq === 4
          ? newer([item(5, turn("turn-5"))], false)
          : newer([item(6, turn("turn-6"))], true);
      }
      return page([item(4, turn("turn-4"))], false);
    });
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const polling = hydrator.loadNewer();
    const earlier = hydrator.loadEarlier();
    await Promise.all([polling, earlier]);

    expect(anchors(readPage)).toEqual([
      { kind: "latest" },
      { kind: "after", seq: 4 },
      { kind: "after", seq: 5 },
      { kind: "before", seq: 4 },
    ]);
    expect(seqs(last())).toEqual([3, 4, 5, 6]);
  });

  it("drops an earlier page asked for during the poll once a reload replaces the timeline", async () => {
    const poll = deferred<GetTimelinePageRpcResult>();
    const readPage = vi
      .fn()
      .mockResolvedValueOnce(page([item(4, turn("turn-4"))], false))
      .mockImplementationOnce(() => poll.promise)
      .mockResolvedValueOnce(page([item(9, turn("turn-9"))], false));
    const { hydrator, last } = subject(readPage);
    await hydrator.start();

    const polling = hydrator.loadNewer();
    const earlier = hydrator.loadEarlier();
    const reloading = hydrator.reload();
    poll.resolve(newer([item(5, turn("turn-5"))], true));
    await Promise.all([polling, earlier, reloading]);

    expect(anchors(readPage)).toEqual([
      { kind: "latest" },
      { kind: "after", seq: 4 },
      { kind: "latest" },
    ]);
    expect(seqs(last())).toEqual([9]);
  });
});
