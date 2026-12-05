import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoachClientCallTimeoutError } from "@enduragent/coach-client";

vi.mock("electron", () => ({
  BrowserWindow: class {},
  net: { fetch: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
}));

import {
  createConnectionTimelineClient,
  installDesktopTimelineIpc,
  type DesktopTimelineClient,
} from "../src/main/timeline-ipc.js";
import {
  DESKTOP_ANSWER_COACH_CARD_CHANNEL,
  DESKTOP_CONVERSATION_HISTORY_CHANNEL,
  DESKTOP_CONVERSATION_MIGRATION_CHANNEL,
  DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL,
  DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL,
  DESKTOP_SEARCH_TIMELINE_CHANNEL,
  DESKTOP_TIMELINE_DAYS_CHANNEL,
  DESKTOP_TIMELINE_PAGE_CHANNEL,
} from "../src/main/constants.js";
import { createDesktopRendererUrl } from "../src/main/renderer-navigation.js";

const RENDERER_URL = createDesktopRendererUrl("A".repeat(43));

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const page = {
  schemaVersion: 1 as const,
  status: "page" as const,
  items: [
    {
      seq: 7,
      localDay: "1998-07-06",
      entry: {
        kind: "turn" as const,
        turnId: "turn-1",
        completedAt: "1998-07-06T00:00:00.000Z",
        athleteText: "a",
        coachText: "b",
      },
    },
  ],
  reachedStart: true,
  reachedEnd: true,
};

const history = { schemaVersion: 1 as const, messages: 2, firstLocalDay: "1998-07-06" };
const migration = { schemaVersion: 1 as const, status: "done" as const };
const deleted = { schemaVersion: 1 as const, status: "deleted" as const, deletedEntries: 3 };
const found = {
  schemaVersion: 1 as const,
  status: "results" as const,
  total: 2,
  firstIndex: 1,
  matches: [{ seq: 4, localDay: "1998-07-06" }],
};
const days = {
  schemaVersion: 1 as const,
  month: "1998-07",
  days: ["1998-07-06"],
  firstDay: "1998-06-02",
  today: "1998-07-18",
};
const refused = { schemaVersion: 1 as const, status: "refused" as const, reason: "unknown-card" };

function fakeClient(): { [K in keyof DesktopTimelineClient]: ReturnType<typeof vi.fn> } {
  return {
    getTimelinePage: vi.fn(async () => page),
    getConversationHistory: vi.fn(async () => history),
    deleteConversationHistory: vi.fn(async () => deleted),
    getConversationMigration: vi.fn(async () => migration),
    retryConversationMigration: vi.fn(async () => migration),
    searchTimeline: vi.fn(async () => found),
    listTimelineDays: vi.fn(async () => days),
    answerCoachCard: vi.fn(async () => refused),
  };
}

function setup(client = fakeClient()) {
  const handlers = new Map<string, Handler>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: Handler) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  };
  const mainFrame = { url: RENDERER_URL };
  const webContents = { isDestroyed: () => false, mainFrame };
  const window = { isDestroyed: () => false, webContents };
  const dispose = installDesktopTimelineIpc({
    ipcMain: ipcMain as never,
    currentWindow: () => window as never,
    run: (operation) => operation(client as unknown as DesktopTimelineClient),
  });
  return {
    client,
    dispose,
    handlers,
    trusted: { sender: webContents, senderFrame: mainFrame },
    handler: (channel: string) => handlers.get(channel)!,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("desktop timeline IPC", () => {
  it("forwards one strict page request from the trusted main frame and returns a parsed copy", async () => {
    const subject = setup();
    const request = { anchor: { kind: "before", seq: 7 }, limit: 25 };

    const result = await subject.handler(DESKTOP_TIMELINE_PAGE_CHANNEL)(subject.trusted, request);

    expect(result).toEqual(page);
    expect(result).not.toBe(page);
    expect(subject.client.getTimelinePage).toHaveBeenCalledWith(request);
  });

  it("forwards the history count, delete, and migration calls with their fixed requests", async () => {
    const subject = setup();

    await expect(
      subject.handler(DESKTOP_CONVERSATION_HISTORY_CHANNEL)(subject.trusted),
    ).resolves.toEqual(history);
    await expect(
      subject.handler(DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL)(subject.trusted, {
        scope: "older-than-90-days",
      }),
    ).resolves.toEqual(deleted);
    await expect(
      subject.handler(DESKTOP_CONVERSATION_MIGRATION_CHANNEL)(subject.trusted),
    ).resolves.toEqual(migration);
    await expect(
      subject.handler(DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL)(subject.trusted),
    ).resolves.toEqual(migration);
    await expect(
      subject.handler(DESKTOP_ANSWER_COACH_CARD_CHANNEL)(subject.trusted, {
        answer: "ride-as-planned",
        localDay: "1998-07-06",
      }),
    ).resolves.toEqual(refused);

    expect(subject.client.getConversationHistory).toHaveBeenCalledWith({});
    expect(subject.client.deleteConversationHistory).toHaveBeenCalledWith({
      scope: "older-than-90-days",
    });
    expect(subject.client.getConversationMigration).toHaveBeenCalledWith({});
    expect(subject.client.retryConversationMigration).toHaveBeenCalledWith({});
    expect(subject.client.answerCoachCard).toHaveBeenCalledWith({
      answer: "ride-as-planned",
      localDay: "1998-07-06",
    });
  });

  it("forwards search and month-day requests and returns parsed copies", async () => {
    const subject = setup();
    const search = { query: "long ride", limit: 50, cursor: { kind: "before", seq: 9 } };

    const result = await subject.handler(DESKTOP_SEARCH_TIMELINE_CHANNEL)(subject.trusted, search);
    expect(result).toEqual(found);
    expect(result).not.toBe(found);
    await expect(
      subject.handler(DESKTOP_TIMELINE_DAYS_CHANNEL)(subject.trusted, { month: "1998-07" }),
    ).resolves.toEqual(days);

    expect(subject.client.searchTimeline).toHaveBeenCalledWith(search);
    expect(subject.client.listTimelineDays).toHaveBeenCalledWith({ month: "1998-07" });
  });

  it("refuses untrusted senders before invoking the daemon", async () => {
    const subject = setup();
    const untrusted = { sender: {}, senderFrame: { url: RENDERER_URL } };

    for (const [channel, args] of [
      [DESKTOP_TIMELINE_PAGE_CHANNEL, [{ anchor: { kind: "latest" }, limit: 25 }]],
      [DESKTOP_CONVERSATION_HISTORY_CHANNEL, []],
      [DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL, [{ scope: "everything" }]],
      [DESKTOP_CONVERSATION_MIGRATION_CHANNEL, []],
      [DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL, []],
      [DESKTOP_SEARCH_TIMELINE_CHANNEL, [{ query: "knee", limit: 5 }]],
      [DESKTOP_TIMELINE_DAYS_CHANNEL, [{ month: "1998-07" }]],
      [DESKTOP_ANSWER_COACH_CARD_CHANNEL, [{ answer: "not-now", changeId: "0".repeat(26) }]],
    ] as const) {
      await expect(subject.handler(channel)(untrusted, ...args)).rejects.toThrow(
        "untrusted desktop timeline request",
      );
    }
    for (const call of Object.values(subject.client)) expect(call).not.toHaveBeenCalled();
  });

  it("refuses malformed requests and extra arguments before invoking the daemon", async () => {
    const subject = setup();

    for (const [channel, args] of [
      [DESKTOP_TIMELINE_PAGE_CHANNEL, []],
      [DESKTOP_TIMELINE_PAGE_CHANNEL, [{ anchor: { kind: "latest" }, limit: 0 }]],
      [DESKTOP_TIMELINE_PAGE_CHANNEL, [{ anchor: { kind: "latest" }, limit: 51 }]],
      [DESKTOP_TIMELINE_PAGE_CHANNEL, [{ anchor: { kind: "latest" }, limit: 25, chatId: "x" }]],
      [DESKTOP_TIMELINE_PAGE_CHANNEL, [{ cursor: null, limit: 25 }]],
      [DESKTOP_TIMELINE_PAGE_CHANNEL, [{ anchor: { kind: "latest" }, limit: 25 }, {}]],
      [DESKTOP_CONVERSATION_HISTORY_CHANNEL, [{}]],
      [DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL, []],
      [DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL, [{ scope: "older-than-a-week" }]],
      [DESKTOP_CONVERSATION_MIGRATION_CHANNEL, [{}]],
      [DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL, [{ force: true }]],
      [DESKTOP_SEARCH_TIMELINE_CHANNEL, [{ query: "", limit: 5 }]],
      [DESKTOP_SEARCH_TIMELINE_CHANNEL, [{ query: "knee", limit: 51 }]],
      [DESKTOP_SEARCH_TIMELINE_CHANNEL, [{ query: "knee", limit: 5, chatId: "telegram:1" }]],
      [DESKTOP_TIMELINE_DAYS_CHANNEL, [{ month: "1998-13" }]],
      [DESKTOP_TIMELINE_DAYS_CHANNEL, []],
      [DESKTOP_ANSWER_COACH_CARD_CHANNEL, []],
      [DESKTOP_ANSWER_COACH_CARD_CHANNEL, [{ answer: "make-it-easier", localDay: "1998-07-06" }]],
      [DESKTOP_ANSWER_COACH_CARD_CHANNEL, [{ answer: "not-now", changeId: "change" }]],
    ] as const) {
      await expect(subject.handler(channel)(subject.trusted, ...args)).rejects.toThrow(
        "invalid desktop timeline request",
      );
    }
    for (const call of Object.values(subject.client)) expect(call).not.toHaveBeenCalled();
  });

  it("redacts deadline failures and malformed daemon responses", async () => {
    const timeout = fakeClient();
    timeout.getTimelinePage.mockRejectedValue(
      new CoachClientCallTimeoutError("getTimelinePage", 30_000),
    );
    const slow = setup(timeout);
    await expect(
      slow.handler(DESKTOP_TIMELINE_PAGE_CHANNEL)(slow.trusted, {
        anchor: { kind: "latest" },
        limit: 25,
      }),
    ).rejects.toThrow("desktop timeline unavailable");

    const leaky = fakeClient();
    leaky.getTimelinePage.mockResolvedValue({ ...page, timelinePath: "/synthetic/private" });
    const malformed = setup(leaky);
    await expect(
      malformed.handler(DESKTOP_TIMELINE_PAGE_CHANNEL)(malformed.trusted, {
        anchor: { kind: "latest" },
        limit: 25,
      }),
    ).rejects.toThrow("desktop timeline unavailable");
  });

  it("removes every handler it installed", () => {
    const subject = setup();
    expect([...subject.handlers.keys()].sort()).toEqual(
      [
        DESKTOP_ANSWER_COACH_CARD_CHANNEL,
        DESKTOP_CONVERSATION_HISTORY_CHANNEL,
        DESKTOP_CONVERSATION_MIGRATION_CHANNEL,
        DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL,
        DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL,
        DESKTOP_SEARCH_TIMELINE_CHANNEL,
        DESKTOP_TIMELINE_DAYS_CHANNEL,
        DESKTOP_TIMELINE_PAGE_CHANNEL,
      ].sort(),
    );

    subject.dispose();

    expect(subject.handlers.size).toBe(0);
  });

  it("opens a deadline-aware coach client per call and closes it afterwards", async () => {
    const client = { call: vi.fn(async () => page), close: vi.fn(async () => {}) };
    const connect = vi.fn(async () => client);
    const timeline = createConnectionTimelineClient(
      {
        url: "ws://127.0.0.1:45001/rpc",
        token: "s".repeat(43),
        athleteHome: "/synthetic/athlete",
      },
      connect as never,
    );

    await expect(
      timeline.getTimelinePage({ anchor: { kind: "latest" }, limit: 25 }),
    ).resolves.toEqual(page);
    expect(client.call).toHaveBeenCalledWith("getTimelinePage", {
      anchor: { kind: "latest" },
      limit: 25,
    });
    expect(client.close).toHaveBeenCalledOnce();
    expect(connect).toHaveBeenCalledWith({
      url: "ws://127.0.0.1:45001/rpc",
      token: "s".repeat(43),
      expectedAthleteHome: "/synthetic/athlete",
    });
  });
});
