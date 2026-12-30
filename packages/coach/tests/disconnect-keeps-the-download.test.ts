import { describe, expect, it, onTestFinished, vi } from "vitest";
import { recordIntervalsCredentialResponse } from "@enduragent/core";
import { encodeIntervalsOAuthCredential } from "../../core/src/intervals-credential.js";
import type { CoachOperationsDependencies } from "../src/operations.js";
import { RUNTIME_CONFIGURATION_DEADLINE_MS } from "../src/operations.js";
import { CLOCK_STEP_MS, pass, useCoachClock } from "./helpers/coach-clock.js";
import {
  INTERVALS_KEY,
  REPLY_MUST_END_MS,
  SILENT_ADDRESS,
  aborted,
  afterAllReadyWork,
  closeCoachesAfterEachTest,
  gate,
  openCoach,
} from "./helpers/refreshing-coach.js";

type Coach = Awaited<ReturnType<typeof openCoach>>;
type CoachOptions = NonNullable<Parameters<typeof openCoach>[0]>;
type Turn = Parameters<Coach["beforeTheNext"]>[0];
type HistoryDownload = NonNullable<CoachOperationsDependencies["backfill"]>;

const SOON_MS = 10_000;
const NEW_KEY = "synthetic-new-key";
const NEW_RIDES = "new rides";
const OLDER_DATA = "older data";
const disconnect = { intervals: { clear_credential: true } } as const;
const saveNewKey = { intervals: { api_key: NEW_KEY, athlete_id: "synthetic" } } as const;
const applied = { status: "applied" } as const;
const refused = (reason: string) => ({ schemaVersion: 3, status: "refused", reason });
const HISTORY_DOWNLOADED = {
  pages: 1,
  artifacts: 0,
  reports: [],
  droppedActivityRows: { sourceRestricted: 0, other: 0, datedLocalDates: [], undatedCount: 0 },
};
const HISTORY_IN_PROGRESS = JSON.stringify({
  v: 1,
  cycle: 0,
  window_start: "1998-01-01",
  window_end: "1998-12-31",
  last_key: "synthetic-activity-0420",
  complete: false,
});
const HISTORY_COMPLETE_LONG_AGO = JSON.stringify({
  v: 1,
  cycle: 0,
  window_start: "1998-01-01",
  window_end: "1998-12-31",
  last_key: null,
  complete: true,
});

useCoachClock();
closeCoachesAfterEachTest();

async function openWithHeldDownload(options: CoachOptions = {}) {
  const provider = gate();
  const downloads = {
    hold: false,
    holdAll: false,
    mostAtOnce: 0,
    ofOlderData: 0,
    order: [] as string[],
  };
  const starts = (what: string): void => {
    const ofNewRides = app.downloadLog.filter(({ end }) => end === "runs").length;
    downloads.mostAtOnce = Math.max(downloads.mostAtOnce, ofNewRides + downloads.ofOlderData);
    downloads.order.push(what);
  };
  const { downloadHistory = async () => HISTORY_DOWNLOADED } = options;
  const app = await openCoach({
    ...options,
    downloadHistory: async (request) => {
      downloads.ofOlderData += 1;
      starts(OLDER_DATA);
      try {
        return await downloadHistory(request);
      } finally {
        downloads.ofOlderData -= 1;
      }
    },
    download: async ({ signal }) => {
      starts(NEW_RIDES);
      if (!downloads.hold) return;
      downloads.hold = downloads.holdAll;
      await Promise.race([provider.opened, aborted(signal)]);
    },
  });
  app.ownerAnswer.open();
  return { app, provider, downloads };
}

type Held = Awaited<ReturnType<typeof openWithHeldDownload>>;

const downloadsStarted = (app: Coach, count: number) =>
  vi.waitFor(() => expect(app.downloads()).toBe(count), { timeout: REPLY_MUST_END_MS });

async function firstDownload({ app, downloads }: Held): Promise<string> {
  downloads.hold = true;
  void app.refresh();
  await downloadsStarted(app, 1);
  return INTERVALS_KEY;
}

async function syncNow({ app, downloads }: Held): Promise<string> {
  await app.refresh();
  downloads.hold = true;
  void Promise.allSettled([app.coach.operations.sync({})]);
  await downloadsStarted(app, 2);
  return INTERVALS_KEY;
}

async function firstDownloadOfANewKey({ app, downloads }: Held): Promise<string> {
  await app.refresh();
  downloads.hold = true;
  await expect(app.coach.operations.configureRuntime(saveNewKey)).resolves.toMatchObject(applied);
  await downloadsStarted(app, 2);
  return NEW_KEY;
}

const situations = [
  ["the first download after the start", firstDownload],
  ["a sync that the athlete started", syncNow],
  ["the first download of a new key", firstDownloadOfANewKey],
] as const;

async function meetsAReply(app: Coach): Promise<void> {
  const storeLane = app.holdStoreLane();
  const answer = app.coach.operations.configureRuntime(disconnect);
  await app.send("while the disconnect waits");
  await app.replyRuns();
  storeLane.open();
  await expect(answer).resolves.toEqual(refused("busy-replying"));
  app.modelAnswer.open();
  await app.replyEnds();
}

async function findsTheKeyInTheEnvironment(app: Coach): Promise<void> {
  await expect(app.coach.operations.configureRuntime(disconnect)).resolves.toEqual(
    refused("managed-by-environment"),
  );
}

async function cannotWriteTheSettings(app: Coach): Promise<void> {
  await expect(app.coach.operations.configureRuntime(disconnect)).rejects.toThrow(
    "synthetic disk is full",
  );
}

async function runsOutOfTime(app: Coach): Promise<void> {
  const storeLane = app.holdStoreLane();
  const answer = expect(app.coach.operations.configureRuntime(disconnect)).rejects.toThrow(
    "time limit passed",
  );
  await pass(RUNTIME_CONFIGURATION_DEADLINE_MS);
  storeLane.open();
  await answer;
}

async function losesItsCaller(app: Coach): Promise<void> {
  const caller = new AbortController();
  const storeLane = app.holdStoreLane();
  const answer = expect(
    app.coach.operations.configureRuntime(disconnect, caller.signal),
  ).rejects.toThrow("synthetic caller went away");
  caller.abort(new Error("synthetic caller went away"));
  storeLane.open();
  await answer;
}

const diskIsFull = (): never => {
  throw new Error("synthetic disk is full");
};
const keyInTheEnvironment = { environment: { INTERVALS_API_KEY: INTERVALS_KEY } };
const fullDisk = { persistRuntimeConfig: diskIsFull };

const intervalsSettings = async (app: Coach) =>
  (await app.coach.operations.getRuntimeConfig({})).intervals;

function finishedSince(app: Coach, first: number): readonly string[] {
  return app.downloadLog
    .slice(first)
    .filter(({ end }) => end === "done")
    .map(({ apiKey }) => apiKey);
}

async function soon(check: () => void): Promise<void> {
  for (let passed = 0; passed < SOON_MS; passed += CLOCK_STEP_MS) {
    try {
      check();
      return;
    } catch {
      await pass(CLOCK_STEP_MS);
    }
  }
  await vi.waitFor(check, { timeout: REPLY_MUST_END_MS });
}

describe("a disconnect that does not succeed", { timeout: 30_000 }, () => {
  const keyIsSavedInTheApp = situations;
  const keyIsInTheEnvironment = situations.slice(0, 2);
  const cases = [
    ["meets a reply", meetsAReply, {}, keyIsSavedInTheApp],
    [
      "finds the key in the environment",
      findsTheKeyInTheEnvironment,
      keyInTheEnvironment,
      keyIsInTheEnvironment,
    ],
    ["runs out of time", runsOutOfTime, {}, keyIsSavedInTheApp],
    ["loses its caller", losesItsCaller, {}, keyIsSavedInTheApp],
  ] as const;

  for (const [way, fails, options, during] of cases)
    it.each(during)(`${way}: %s runs again by itself`, async (_name, start) => {
      const held = await openWithHeldDownload(options);
      await downloadRunsAgain(held, await start(held), fails);
    });

  it.each(situations)(
    "cannot write the settings: %s runs again by itself",
    async (_name, start) => {
      let full = false;
      const held = await openWithHeldDownload({
        persistRuntimeConfig: () => {
          if (full) diskIsFull();
        },
      });
      const key = await start(held);
      full = true;
      await downloadRunsAgain(held, key, cannotWriteTheSettings);
    },
  );

  async function downloadRunsAgain(
    { app, provider, downloads }: Held,
    key: string,
    fails: (app: Coach) => Promise<void>,
  ): Promise<void> {
    const held = app.downloads() - 1;
    await fails(app);
    provider.open();
    expect(await intervalsSettings(app)).toMatchObject({ credential_configured: true });
    await soon(() =>
      expect(finishedSince(app, held), "the download runs again by itself").toEqual([key]),
    );
    await pass(SOON_MS);
    expect(finishedSince(app, held), "one download is enough").toEqual([key]);
    expect(downloads.mostAtOnce).toBe(1);
  }

  it("runs out of time while the new settings are built, and the key stays", async () => {
    const persistRuntimeConfig = vi.fn();
    const { app } = await openWithHeldDownload({ persistRuntimeConfig });
    await app.refresh();
    const built = vi.fn(() => vi.advanceTimersByTime(RUNTIME_CONFIGURATION_DEADLINE_MS));
    app.whileTheNextSettingsAreBuilt(built);
    await expect(app.coach.operations.configureRuntime(disconnect)).rejects.toThrow(
      "time limit passed",
    );
    expect(built).toHaveBeenCalledOnce();
    expect(await intervalsSettings(app)).toMatchObject({ credential_configured: true });
    expect(persistRuntimeConfig, "the settings file is not touched").not.toHaveBeenCalled();
  });

  it("runs the download again when two disconnects in a row fail", async () => {
    const held = await openWithHeldDownload(fullDisk);
    await firstDownload(held);
    await Promise.all([cannotWriteTheSettings(held.app), cannotWriteTheSettings(held.app)]);
    held.provider.open();
    await soon(() =>
      expect(finishedSince(held.app, 0), "the download runs again by itself").toEqual([
        INTERVALS_KEY,
      ]),
    );
    expect(held.downloads.mostAtOnce).toBe(1);
  });

  it("starts no download with a key that intervals.icu rejected", async () => {
    const signIn = encodeIntervalsOAuthCredential("synthetic-rejected-token");
    onTestFinished(() => recordIntervalsCredentialResponse(signIn, 200));
    const held = await openWithHeldDownload({ ...fullDisk, intervalsKey: signIn });
    await firstDownload(held);
    recordIntervalsCredentialResponse(signIn, 401);
    await cannotWriteTheSettings(held.app);
    held.provider.open();
    await pass(SOON_MS);
    expect(held.app.downloads()).toBe(1);
  });

  it("does not take a sync with it that waited behind it", async () => {
    const held = await openWithHeldDownload(fullDisk);
    await firstDownload(held);
    const storeLane = held.app.holdStoreLane();
    const failed = cannotWriteTheSettings(held.app);
    await afterAllReadyWork();
    const synced = expect(
      held.app.coach.operations.sync({}),
      "the sync that waited is done",
    ).resolves.toMatchObject({ backfill: "completed" });
    storeLane.open();
    await failed;
    held.provider.open();
    await synced;
    await soon(() =>
      expect(finishedSince(held.app, 0), "the download runs again by itself").toContain(
        INTERVALS_KEY,
      ),
    );
    expect(held.downloads.mostAtOnce).toBe(1);
  });

  it("downloads once when it stopped the account check before the first download", async () => {
    const app = await openCoach(fullDisk);
    void app.refresh();
    await app.ownerAsked();
    const failed = cannotWriteTheSettings(app);
    app.ownerAnswer.open();
    await failed;
    await soon(() => expect(finishedSince(app, 0)).toEqual([INTERVALS_KEY]));
    await pass(SOON_MS);
    expect(finishedSince(app, 0)).toEqual([INTERVALS_KEY]);
  });

  it("starts no download when none was running", async () => {
    const { app } = await openWithHeldDownload(fullDisk);
    await app.refresh();
    await cannotWriteTheSettings(app);
    await pass(SOON_MS);
    expect(app.downloads()).toBe(1);
  });

  it("starts no download when it fails while the coach closes", async () => {
    const hostAdapters = gate();
    let closed: Promise<void> | undefined;
    const held = await openWithHeldDownload({
      closeHostAdapters: () => hostAdapters.opened,
      persistRuntimeConfig: () => {
        closed = held.app.coach.close();
        diskIsFull();
      },
    });
    await firstDownload(held);
    try {
      await cannotWriteTheSettings(held.app);
      await pass(SOON_MS);
      expect(held.app.downloads(), "no download starts while the coach closes").toBe(1);
    } finally {
      hostAdapters.open();
    }
    await closed;
    expect(held.app.downloads()).toBe(1);
  });

  it("starts no download when the coach is told to stop while the download waits for its turn", async () => {
    const hostAdapters = gate();
    const held = await openWithHeldDownload({
      ...fullDisk,
      closeHostAdapters: () => hostAdapters.opened,
    });
    let storeLane: ReturnType<Coach["holdStoreLane"]> | undefined;
    let closed: Promise<void> | undefined;
    try {
      await firstDownload(held);
      held.app.beforeTheNext("runWindowAfter", () => {
        storeLane = held.app.holdStoreLane();
      });
      await cannotWriteTheSettings(held.app);
      await vi.waitFor(() => expect(storeLane, "the download waits").toBeDefined(), {
        timeout: REPLY_MUST_END_MS,
      });
      closed = held.app.coach.close();
      storeLane?.open();
      await pass(SOON_MS);
      expect(held.app.downloads(), "no download starts while the coach closes").toBe(1);
    } finally {
      hostAdapters.open();
    }
    await closed;
  });

  it.each([0, 500, 1_000, 2_000])(
    "starts no download when the coach is told to stop %i ms later",
    async (laterMs) => {
      const held = await openWithHeldDownload(fullDisk);
      held.downloads.holdAll = true;
      await firstDownload(held);
      await cannotWriteTheSettings(held.app);
      await pass(laterMs);
      const closed = held.app.coach.close();
      const startedBefore = held.app.downloads();
      await closed;
      await pass(SOON_MS);
      expect(held.app.downloads()).toBe(startedBefore);
      expect(held.app.downloadLog.map(({ end }) => end)).not.toContain("runs");
    },
  );
});

describe(
  "the download of the older training data, stopped by a disconnect that fails",
  { timeout: 30_000 },
  () => {
    async function historyIs(app: Coach, cursor: string): Promise<void> {
      await app.store.run(
        "INSERT INTO source_watermark (source, lane, watermark) VALUES ('intervals-icu', 'bulk-fit', ?)",
        [cursor],
      );
    }

    async function afterTheStart(app: Coach): Promise<void> {
      await historyIs(app, HISTORY_IN_PROGRESS);
      await app.refresh();
    }

    async function afterSyncNow(app: Coach): Promise<void> {
      await app.refresh();
      await historyIs(app, HISTORY_IN_PROGRESS);
      await app.coach.operations.sync({});
    }

    async function onTheFirstPageOfTheFirstSync(app: Coach): Promise<void> {
      await app.refresh();
      await app.coach.operations.sync({});
    }

    async function onTheFirstPageAfterALongTime(app: Coach): Promise<void> {
      await app.refresh();
      await historyIs(app, HISTORY_COMPLETE_LONG_AGO);
      await app.coach.operations.sync({});
    }

    it.each([
      ["after the start", afterTheStart],
      ["after Sync now", afterSyncNow],
      ["on the first page of the first Sync now", onTheFirstPageOfTheFirstSync],
      ["on the first page of a Sync now after a long time", onTheFirstPageAfterALongTime],
    ])("goes on by itself: %s", async (_name, start) => {
      const provider = gate();
      const ends: string[] = [];
      const downloadHistory: HistoryDownload = async ({ signal }) => {
        const index = ends.push("runs") - 1;
        try {
          if (index === 0) await Promise.race([provider.opened, aborted(signal)]);
          ends[index] = "done";
          return HISTORY_DOWNLOADED;
        } catch (error) {
          ends[index] = "stopped";
          throw error;
        }
      };
      const { app, downloads } = await openWithHeldDownload({ ...fullDisk, downloadHistory });
      void Promise.allSettled([start(app)]);
      await vi.waitFor(() => expect(ends).toEqual(["runs"]), { timeout: REPLY_MUST_END_MS });
      const before = downloads.order.length;
      await cannotWriteTheSettings(app);
      provider.open();
      await soon(() =>
        expect(ends, "the download of the older training data goes on").toContain("done"),
      );
      expect(downloads.order.slice(before, before + 2), "the new rides come first").toEqual([
        NEW_RIDES,
        OLDER_DATA,
      ]);
      await pass(SOON_MS);
      expect(ends, "the older data is asked for once more").toEqual(["stopped", "done"]);
      expect(downloads.mostAtOnce).toBe(1);
    });

    const historyIsDone: HistoryDownload = async () => HISTORY_DOWNLOADED;
    const historyFails: HistoryDownload = () =>
      Promise.reject(new Error("synthetic history failure"));
    const historyTakesLong: HistoryDownload = async ({ signal, baseFetch = fetch }) => {
      await baseFetch(SILENT_ADDRESS, { signal: signal ?? null });
      return HISTORY_DOWNLOADED;
    };

    describe.each([
      ["fails", historyFails],
      ["takes long", historyTakesLong],
    ])("does not hold back new rides when it is unfinished and %s", (_name, history) => {
      it.each([
        ["the first download after the start, and a reply", firstDownload, meetsAReply],
        [
          "the first download of a new key, and a full disk",
          firstDownloadOfANewKey,
          cannotWriteTheSettings,
        ],
      ] as const)("%s", async (_situation, start, fails) => {
        let full = false;
        const held = await openWithHeldDownload({
          downloadHistory: history,
          persistRuntimeConfig: () => {
            if (full) diskIsFull();
          },
        });
        const { app, provider, downloads } = held;
        const key = await start(held);
        await historyIs(app, HISTORY_IN_PROGRESS);
        const stopped = app.downloads() - 1;
        const before = downloads.order.length;
        full = true;
        await fails(app);
        provider.open();
        await soon(() =>
          expect(finishedSince(app, stopped), "the new rides arrive").toEqual([key]),
        );
        await soon(() =>
          expect(downloads.order.slice(before, before + 2), "then the older data").toEqual([
            NEW_RIDES,
            OLDER_DATA,
          ]),
        );
        expect(downloads.mostAtOnce).toBe(1);
      });
    });

    async function happens(
      turn: Turn,
      act: (app: Coach, disk: { full: boolean }) => void,
      options: CoachOptions = {},
    ): Promise<Held> {
      const disk = { full: true };
      const held = await openWithHeldDownload({
        ...options,
        persistRuntimeConfig: () => {
          if (disk.full) diskIsFull();
        },
      });
      held.downloads.holdAll = true;
      await firstDownload(held);
      await historyIs(held.app, HISTORY_IN_PROGRESS);
      await cannotWriteTheSettings(held.app);
      await downloadsStarted(held.app, 2);
      const acts = vi.fn(() => {
        expect(held.downloads.order).toEqual([NEW_RIDES, NEW_RIDES]);
        act(held.app, disk);
      });
      held.app.beforeTheNext(turn, acts);
      held.provider.open();
      await soon(() => expect(acts).toHaveReturned());
      return held;
    }

    describe.each([
      ["when the coach looks for older data", "runExclusive"],
      ["when the older data asks for its turn", "runWindowAfter"],
    ] as const)("after the new rides, %s", (_name, turn) => {
      it("a second disconnect succeeds: nothing more is downloaded", async () => {
        let second: Promise<unknown> | undefined;
        const { app, downloads } = await happens(turn, (coach, disk) => {
          disk.full = false;
          second = coach.coach.operations.configureRuntime(disconnect);
        });
        await expect(second).resolves.toMatchObject(applied);
        await pass(SOON_MS);
        expect(await intervalsSettings(app)).toMatchObject({ credential_configured: false });
        expect(downloads.order).toEqual([NEW_RIDES, NEW_RIDES]);
      });

      it("a second disconnect fails: the older data still goes on, once", async () => {
        let second: Promise<void> | undefined;
        const { app, downloads } = await happens(turn, (coach) => {
          second = cannotWriteTheSettings(coach);
        });
        await second;
        await soon(() => expect(downloads.order).toContain(OLDER_DATA));
        await pass(SOON_MS);
        expect(downloads.order.filter((what) => what === OLDER_DATA)).toHaveLength(1);
        expect(downloads.mostAtOnce).toBe(1);
        expect(app.downloadLog.at(-1)?.end).toBe("done");
      });

      it("the coach closes: nothing more is downloaded", async () => {
        const hostAdapters = gate();
        let closed: Promise<void> | undefined;
        try {
          const { downloads } = await happens(
            turn,
            (coach) => {
              closed = coach.coach.close();
            },
            { closeHostAdapters: () => hostAdapters.opened },
          );
          await pass(SOON_MS);
          expect(downloads.order, "while the coach closes").toEqual([NEW_RIDES, NEW_RIDES]);
        } finally {
          hostAdapters.open();
        }
        await closed;
      });
    });

    it("uses a new key that is saved after the new rides", async () => {
      const keys = new Set<string>();
      let saved: Promise<unknown> | undefined;
      const { downloads } = await happens(
        "runExclusive",
        (coach, disk) => {
          disk.full = false;
          saved = coach.coach.operations.configureRuntime(saveNewKey);
        },
        {
          downloadHistory: async ({ apiKey }) => {
            keys.add(apiKey);
            return HISTORY_DOWNLOADED;
          },
        },
      );
      await expect(saved).resolves.toMatchObject(applied);
      await soon(() => expect(downloads.order).toContain(OLDER_DATA));
      await pass(SOON_MS);
      expect([...keys], "the older data uses the new key").toEqual([NEW_KEY]);
      expect(downloads.mostAtOnce).toBe(1);
    });

    it("is not asked for again after a later stop, when it went on and is done", async () => {
      let full = true;
      const downloadHistory = vi
        .fn(historyIsDone)
        .mockImplementationOnce(({ signal }) => aborted(signal));
      const held = await openWithHeldDownload({
        downloadHistory,
        persistRuntimeConfig: () => {
          if (full) diskIsFull();
        },
      });
      void Promise.allSettled([onTheFirstPageOfTheFirstSync(held.app)]);
      await vi.waitFor(() => expect(downloadHistory).toHaveBeenCalledOnce(), {
        timeout: REPLY_MUST_END_MS,
      });
      await cannotWriteTheSettings(held.app);
      await soon(() => expect(downloadHistory, "the older data goes on").toHaveBeenCalledTimes(2));
      await pass(SOON_MS);
      full = false;
      const before = held.app.downloads();
      held.downloads.hold = true;
      await held.app.coach.operations.configureRuntime(saveNewKey);
      await downloadsStarted(held.app, before + 1);
      full = true;
      await cannotWriteTheSettings(held.app);
      held.provider.open();
      await soon(() =>
        expect(finishedSince(held.app, before), "the new rides arrive").toContain(NEW_KEY),
      );
      await pass(SOON_MS);
      expect(downloadHistory, "it is not asked for again").toHaveBeenCalledTimes(2);
    });

    it.each([
      ["was done", historyIsDone],
      ["had failed by itself", historyFails],
    ])("does not hold back new rides when it %s before", async (_name, history) => {
      let full = false;
      const downloadHistory = vi.fn(history);
      const held = await openWithHeldDownload({
        downloadHistory,
        persistRuntimeConfig: () => {
          if (full) diskIsFull();
        },
      });
      await held.app.refresh();
      await Promise.allSettled([held.app.coach.operations.sync({})]);
      const before = held.app.downloads();
      held.downloads.hold = true;
      await held.app.coach.operations.configureRuntime(saveNewKey);
      await downloadsStarted(held.app, before + 1);
      full = true;
      await cannotWriteTheSettings(held.app);
      held.provider.open();
      await soon(() =>
        expect(finishedSince(held.app, before), "the new rides arrive").toEqual([NEW_KEY]),
      );
      expect(downloadHistory, "the older data is not asked for again").toHaveBeenCalledOnce();
    });
  },
);

describe("a disconnect that succeeds", { timeout: 30_000 }, () => {
  async function noDownloadUsesTheOldKey(app: Coach): Promise<void> {
    const started = app.downloads();
    expect(await intervalsSettings(app)).toMatchObject({ credential_configured: false });
    await pass(SOON_MS);
    expect(app.downloads(), "no download starts with the old key").toBe(started);
    expect(app.downloadLog.at(-1)?.end, "the running download was stopped").toBe("stopped");
    expect(app.downloadLog.map(({ end }) => end)).not.toContain("runs");
  }

  it.each(situations)("ends %s, and none runs with the old key", async (_name, start) => {
    const held = await openWithHeldDownload();
    await start(held);
    await expect(held.app.coach.operations.configureRuntime(disconnect)).resolves.toMatchObject(
      applied,
    );
    held.provider.open();
    await noDownloadUsesTheOldKey(held.app);
  });

  const gaps = [0, 500, 1_000, 2_000];
  it.each(gaps)("%i ms after one that a reply refused", async (laterMs) => {
    const held = await openWithHeldDownload();
    held.downloads.holdAll = true;
    await firstDownload(held);
    await meetsAReply(held.app);
    await pass(laterMs);
    await expect(held.app.coach.operations.configureRuntime(disconnect)).resolves.toMatchObject(
      applied,
    );
    await noDownloadUsesTheOldKey(held.app);
  });

  it.each(gaps)("%i ms after one that could not write the settings", async (laterMs) => {
    let full = true;
    const held = await openWithHeldDownload({
      persistRuntimeConfig: () => {
        if (full) diskIsFull();
      },
    });
    held.downloads.holdAll = true;
    await firstDownload(held);
    await cannotWriteTheSettings(held.app);
    full = false;
    await pass(laterMs);
    await expect(held.app.coach.operations.configureRuntime(disconnect)).resolves.toMatchObject(
      applied,
    );
    await noDownloadUsesTheOldKey(held.app);
  });

  it("waits behind one that cannot write the settings", async () => {
    let full = true;
    const held = await openWithHeldDownload({
      persistRuntimeConfig: () => {
        if (!full) return;
        full = false;
        diskIsFull();
      },
    });
    held.downloads.holdAll = true;
    await firstDownload(held);
    await Promise.all([
      cannotWriteTheSettings(held.app),
      expect(held.app.coach.operations.configureRuntime(disconnect)).resolves.toMatchObject(
        applied,
      ),
    ]);
    await noDownloadUsesTheOldKey(held.app);
  });

  it("removes the key, and its time limit passes before it can answer", async () => {
    let storeLane: ReturnType<Coach["holdStoreLane"]> | undefined;
    const held = await openWithHeldDownload({
      persistRuntimeConfig: () => {
        storeLane = held.app.holdStoreLane();
      },
    });
    await firstDownload(held);
    const answer = expect(held.app.coach.operations.configureRuntime(disconnect)).rejects.toThrow(
      "time limit passed",
    );
    await vi.waitFor(() => expect(storeLane).toBeDefined());
    await pass(RUNTIME_CONFIGURATION_DEADLINE_MS);
    storeLane?.open();
    await answer;
    await noDownloadUsesTheOldKey(held.app);
  });
});

describe("a message during a download", { timeout: 30_000 }, () => {
  it("gets its whole reply, and a disconnect after it is done", async () => {
    const held = await openWithHeldDownload();
    await firstDownload(held);
    held.app.modelAnswer.open();
    await held.app.send("during the download");
    await held.app.replyEnds();
    expect(held.app.timesModelAsked()).toBe(1);
    expect(held.app.downloadLog.map(({ end }) => end)).toEqual(["runs"]);
    await expect(held.app.coach.operations.configureRuntime(disconnect)).resolves.toMatchObject(
      applied,
    );
  });
});
