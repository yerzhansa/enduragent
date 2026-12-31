import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCompactionJob, type CompactionJobInput } from "../src/agent/compaction-job.js";
import {
  ConversationCompactionScheduler,
  MAINTENANCE_MODEL_CALLS_PER_DAY,
  type CompactionRunContext,
  type CompactionRunner,
} from "../src/agent/compaction-scheduler.js";
import type {
  ContextEntry,
  ContextEpisode,
  ConversationContextPort,
  EpisodeDraft,
} from "../src/agent/conversation-context.js";
import {
  EPISODE_MAX_CHARS,
  EpisodeSummaryFailedError,
  MaintenanceBudgetExhaustedError,
} from "../src/agent/episode-summary.js";
import type { LoggerPort } from "../src/host-ports.js";

const TAIL_BUDGET = 10_000;

function turn(seq: number, localDay = "1998-03-02"): ContextEntry {
  return {
    seq,
    kind: "turn",
    localDay,
    tokens: 1_000,
    messages: [
      { role: "user", content: `question ${seq}` },
      { role: "assistant", content: `answer ${seq}` },
    ],
    facts: {
      athleteText: `question ${seq}`,
      ...(seq === 2 ? { planReference: "looked at Training Week 3" } : {}),
    },
  };
}

class MemoryConversation implements ConversationContextPort {
  readonly chatId = "desktop";
  readonly committed: EpisodeDraft[] = [];
  flushedThroughSeq = 0;
  readonly flushWindows: [number, number][] = [];

  constructor(
    readonly entries: ContextEntry[],
    readonly compaction = new ConversationCompactionScheduler({
      localDay: () => "1998-03-02",
      onError: () => undefined,
    }),
  ) {}

  async read() {
    const newest = this.committed.at(-1);
    const episodes: ContextEpisode[] = this.committed.map((draft) => ({ ...draft }));
    return {
      originSeq: 1,
      flushedThroughSeq: this.flushedThroughSeq,
      episodes,
      tail: this.entries.filter((entry) => entry.seq > (newest?.lastSeq ?? 0)),
    };
  }

  async readFlushWindow(afterSeq: number, throughSeq: number): Promise<ModelMessage[]> {
    this.flushWindows.push([afterSeq, throughSeq]);
    return this.entries
      .filter((entry) => entry.seq > afterSeq && entry.seq <= throughSeq)
      .flatMap((entry) => [...entry.messages]);
  }

  async advanceFlushWatermark(throughSeq: number) {
    this.flushedThroughSeq = Math.max(this.flushedThroughSeq, throughSeq);
  }

  async commitEpisode(draft: EpisodeDraft) {
    const expected = (this.committed.at(-1)?.lastSeq ?? 0) + 1;
    if (draft.firstSeq !== expected) return "stale" as const;
    this.committed.push(draft);
    return "committed" as const;
  }
}

const log: LoggerPort = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

function run(overrides: Partial<CompactionRunContext> = {}): CompactionRunContext {
  return {
    signal: new AbortController().signal,
    failuresFor: () => 0,
    hasSavedOlderPart: () => false,
    rememberOlderPart: () => undefined,
    modelCallsLeft: () => 12,
    chargeModelCalls: () => undefined,
    ...overrides,
  };
}

function job(
  port: MemoryConversation,
  overrides: Partial<CompactionJobInput> = {},
): CompactionJobInput {
  return {
    port,
    run: run(),
    log,
    tailBudget: async () => TAIL_BUDGET,
    flush: async () => ({ steps: 1 }),
    summarize: async () => ({ text: "## Athlete Profile\n- summary", model: "stub-compact" }),
    ...overrides,
  };
}

function conversation(turns = 20): MemoryConversation {
  return new MemoryConversation(Array.from({ length: turns }, (_, index) => turn(index + 1)));
}

beforeEach(() => {
  vi.mocked(log.warn).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("background compaction job", () => {
  it("flushes the range, summarizes only its entries and commits one episode", async () => {
    const port = conversation();
    const flushed: ModelMessage[][] = [];
    const summarized: ContextEntry[][] = [];

    const outcome = await runCompactionJob(
      job(port, {
        flush: async (messages) => {
          flushed.push(messages);
          return { steps: 1 };
        },
        summarize: async (entries) => {
          summarized.push([...entries]);
          return { text: "Summary of the first stretch.", model: "stub-compact" };
        },
      }),
    );

    expect(outcome).toEqual({ status: "committed", firstSeq: 1, kind: "summary" });
    expect(port.committed).toMatchObject([
      { firstSeq: 1, lastSeq: 10, kind: "summary", model: "stub-compact", modelEntries: 10 },
    ]);
    expect(port.flushedThroughSeq).toBe(10);
    expect(flushed[0]).toHaveLength(20);
    expect(summarized[0]?.map((entry) => entry.seq)).toEqual(
      Array.from({ length: 10 }, (_, index) => index + 1),
    );
  });

  it("does nothing while the tail is at or under 0.8 of the budget", async () => {
    const port = conversation(8);
    expect(await runCompactionJob(job(port))).toEqual({ status: "idle" });
    expect(port.committed).toEqual([]);
  });

  it("a failed flush does not block the episode and leaves the watermark behind", async () => {
    const port = conversation();
    const outcome = await runCompactionJob(
      job(port, {
        flush: async () => {
          throw new Error("flush provider down");
        },
      }),
    );
    expect(outcome).toMatchObject({ status: "committed", kind: "summary" });
    expect(port.flushedThroughSeq).toBe(0);
    expect(log.warn).toHaveBeenCalledWith("conversation_flush_failed", expect.any(Error));

    port.entries.push(...Array.from({ length: 10 }, (_, index) => turn(index + 21)));
    await runCompactionJob(job(port));
    const [waiting, newest] = port.committed.map(({ lastSeq }) => lastSeq);
    expect(port.flushWindows.slice(1)).toEqual([
      [0, waiting],
      [waiting, newest],
    ]);
    expect(port.flushedThroughSeq).toBe(newest);
  });

  it("does not flush messages the watermark already covers", async () => {
    const port = conversation();
    port.flushedThroughSeq = 10;
    const flush = vi.fn(async () => ({ steps: 1 }));
    await runCompactionJob(job(port, { flush }));
    expect(flush).not.toHaveBeenCalled();
    expect(port.committed).toHaveLength(1);
  });

  it("the third failed summary on a range commits a digest at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const port = conversation();
    const summarize = vi.fn(async (_entries: readonly ContextEntry[]) => {
      throw new EpisodeSummaryFailedError("audit");
    });
    port.compaction.attach((context) => runCompactionJob(job(port, { run: context, summarize })));
    port.compaction.request();
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(summarize).toHaveBeenCalledTimes(2);
    expect(port.committed).toEqual([]);

    await vi.advanceTimersByTimeAsync(600_000);

    const firstRange = summarize.mock.calls.filter(([entries]) => entries[0]?.seq === 1);
    expect(firstRange).toHaveLength(3);
    expect(port.committed.length).toBeGreaterThanOrEqual(1);
    const [digest] = port.committed;
    expect(digest).toMatchObject({ firstSeq: 1, kind: "digest", model: null });
    expect(digest?.text).toContain("[1998-03-02]\n- Athlete: question 1\n- Athlete: question 2");
    expect(digest?.text).toContain("- Plan: looked at Training Week 3");
    expect(digest!.text.length).toBeLessThanOrEqual(EPISODE_MAX_CHARS);
    port.compaction.stop();
  });

  it("writes a digest once the day's maintenance calls are spent", async () => {
    const port = conversation();
    const flush = vi.fn(async () => ({ steps: 1 }));
    const outcome = await runCompactionJob(
      job(port, {
        run: run({ modelCallsLeft: () => 0 }),
        flush,
        summarize: async () => {
          throw new MaintenanceBudgetExhaustedError();
        },
      }),
    );
    expect(outcome).toMatchObject({ status: "committed", kind: "digest" });
    expect(flush).not.toHaveBeenCalled();
    expect(port.flushedThroughSeq).toBe(0);
  });

  it("commits nothing when another job already committed the range", async () => {
    const port = conversation();
    const first = runCompactionJob(job(port));
    const second = runCompactionJob(job(port));
    const outcomes = await Promise.all([first, second]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["committed", "stale"]);
    expect(port.committed).toHaveLength(1);
  });

  it("stops without committing when a turn aborts the summary", async () => {
    const port = conversation();
    const controller = new AbortController();
    const outcome = await runCompactionJob(
      job(port, {
        run: run({ signal: controller.signal }),
        summarize: async () => {
          controller.abort();
          throw new Error("aborted");
        },
      }),
    );
    expect(outcome).toEqual({ status: "aborted" });
    expect(port.committed).toEqual([]);
    expect(log.warn).not.toHaveBeenCalled();
  });
  it("never flushes a range again once an aborted flush has written to memory", async () => {
    const port = conversation();
    const controller = new AbortController();
    const outcome = await runCompactionJob(
      job(port, {
        run: run({ signal: controller.signal }),
        flush: async (_messages, options) => {
          await options?.beforeWrite?.();
          controller.abort();
          throw new Error("aborted");
        },
      }),
    );
    expect(outcome).toEqual({ status: "aborted" });
    const [[, cut] = [0, 0]] = port.flushWindows;
    expect(port.flushedThroughSeq).toBe(cut);

    const flush = vi.fn(async () => ({ steps: 1 }));
    await runCompactionJob(job(port, { flush }));
    expect(flush).not.toHaveBeenCalled();
    expect(port.committed).toHaveLength(1);
  });

  it("moves the watermark to the cut before the flush's first memory write lands", async () => {
    const port = conversation();
    const atFirstWrite: number[] = [];
    await runCompactionJob(
      job(port, {
        flush: async (_messages, options) => {
          await options.beforeWrite();
          atFirstWrite.push(port.flushedThroughSeq);
          await options.beforeWrite();
          return { steps: 1 };
        },
      }),
    );
    const [[, cut] = [0, 0]] = port.flushWindows;
    expect(atFirstWrite).toEqual([cut]);
  });

  it("keeps the window for the next flush when the watermark refused and the flush then failed", async () => {
    const port = conversation();
    const advance = port.advanceFlushWatermark.bind(port);
    let refusals = 1;
    port.advanceFlushWatermark = async (throughSeq) => {
      if (refusals-- > 0) throw new Error("database is locked");
      await advance(throughSeq);
    };
    const controller = new AbortController();
    const outcome = await runCompactionJob(
      job(port, {
        run: run({ signal: controller.signal }),
        flush: async (_messages, options) => {
          await options.beforeWrite().catch(() => undefined);
          controller.abort();
          throw new Error("aborted");
        },
      }),
    );
    expect(outcome).toEqual({ status: "aborted" });
    expect(port.flushedThroughSeq).toBe(0);

    const flush = vi.fn(async () => ({ steps: 1 }));
    await runCompactionJob(job(port, { flush }));
    expect(flush).toHaveBeenCalledOnce();
  });

  it("asks again for the watermark after a refusal, so a later memory write can land", async () => {
    const port = conversation();
    const advance = port.advanceFlushWatermark.bind(port);
    let refusals = 1;
    port.advanceFlushWatermark = async (throughSeq) => {
      if (refusals-- > 0) throw new Error("database is locked");
      await advance(throughSeq);
    };
    const refused: PromiseSettledResult<void>[] = [];
    let atRetry = -1;
    await runCompactionJob(
      job(port, {
        flush: async (_messages, options) => {
          refused.push(
            ...(await Promise.allSettled([options.beforeWrite(), options.beforeWrite()])),
          );
          await options.beforeWrite();
          atRetry = port.flushedThroughSeq;
          return { steps: 1 };
        },
      }),
    );
    const [[, cut] = [0, 0]] = port.flushWindows;
    expect({ refused: refused.map((result) => result.status), atRetry }).toEqual({
      refused: ["rejected", "rejected"],
      atRetry: cut,
    });
  });

  it("charges the day's budget for every provider call a flush makes", async () => {
    const port = conversation();
    const charged: number[] = [];
    const flush = vi.fn(async () => ({ steps: 3 }));
    await runCompactionJob(
      job(port, {
        run: run({ modelCallsLeft: () => 5, chargeModelCalls: (calls) => charged.push(calls) }),
        flush,
        summarize: async (_entries, _signal, chargeModelCall) => {
          chargeModelCall();
          return { text: "## Athlete Profile\n- summary", model: "stub-compact" };
        },
      }),
    );
    expect(flush).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ maxSteps: 5 }));
    expect(charged).toEqual([3, 1]);
  });

  it("charges an aborted flush for its finished steps and the call in flight", async () => {
    const port = conversation();
    const controller = new AbortController();
    const charged: number[] = [];
    await runCompactionJob(
      job(port, {
        run: run({ signal: controller.signal, chargeModelCalls: (calls) => charged.push(calls) }),
        flush: async (_messages, options) => {
          options?.onStepFinish?.();
          options?.onStepFinish?.();
          controller.abort();
          throw new Error("aborted");
        },
      }),
    );
    expect(charged).toEqual([3]);
  });
});

function dayWith(calls: number, overrides: Partial<CompactionRunContext> = {}) {
  let left = calls;
  return run({
    modelCallsLeft: () => left,
    chargeModelCalls: (used) => {
      left -= used;
    },
    ...overrides,
  });
}

const TURNS_IN_A_PART = 10;

async function conversationWithTwoWaitingParts(): Promise<MemoryConversation> {
  const port = conversation(2 * TURNS_IN_A_PART);
  for (let part = 0; part < 2; part += 1) {
    await runCompactionJob(job(port, { run: dayWith(0) }));
    const next = port.entries.length + 1;
    port.entries.push(...Array.from({ length: TURNS_IN_A_PART }, (_, index) => turn(next + index)));
  }
  expect(port.committed.map(({ lastSeq }) => lastSeq)).toEqual([10, 20]);
  expect(port.flushedThroughSeq).toBe(0);
  return port;
}

function turnsIn(messages: readonly ModelMessage[]): [number, number] {
  const turns = messages.map(({ content }) => Number(String(content).split(" ")[1]));
  return [Math.min(...turns), Math.max(...turns)];
}

type Save = CompactionJobInput["flush"];

function recordingSaves(save: Save) {
  const saves: [number, number][] = [];
  const flush: Save = (messages, options) => {
    saves.push(turnsIn(messages));
    return save(messages, options);
  };
  return { saves, flush };
}

const OLDEST: [number, number] = [1, 10];
const MIDDLE: [number, number] = [11, 20];
const NEWEST: [number, number] = [21, 30];

function leaveNoMessagesInTheOldest(port: MemoryConversation): void {
  const read = port.readFlushWindow.bind(port);
  port.readFlushWindow = async (afterSeq, throughSeq) =>
    throughSeq === OLDEST[1] ? [] : read(afterSeq, throughSeq);
}

describe("a background compaction job with parts that wait for their save", () => {
  it("saves each part by itself, the oldest first, and passes only that part at its first write", async () => {
    const port = await conversationWithTwoWaitingParts();
    const atFirstWrite: number[] = [];
    const { saves, flush } = recordingSaves(async (_messages, { beforeWrite }) => {
      await beforeWrite();
      atFirstWrite.push(port.flushedThroughSeq);
      return { steps: 2 };
    });

    const outcome = await runCompactionJob(job(port, { run: dayWith(12), flush }));

    expect(saves).toEqual([OLDEST, MIDDLE, NEWEST]);
    expect(atFirstWrite).toEqual([10, 20, 30]);
    expect(outcome).toMatchObject({ status: "committed", kind: "summary" });
  });

  it.each([
    { calls: 4, steps: 5, saved: [] },
    { calls: 5, steps: 5, saved: [OLDEST] },
    { calls: 6, steps: 5, saved: [OLDEST] },
    { calls: 7, steps: 1, saved: [OLDEST] },
    { calls: 8, steps: 1, saved: [OLDEST, MIDDLE] },
    { calls: 10, steps: 5, saved: [OLDEST] },
    { calls: 11, steps: 5, saved: [OLDEST] },
    { calls: 12, steps: 5, saved: [OLDEST, MIDDLE] },
    { calls: 12, steps: 3, saved: [OLDEST, MIDDLE] },
    { calls: 12, steps: 2, saved: [OLDEST, MIDDLE, NEWEST] },
  ])(
    "asks before each part if a whole save fits, and after the first save also the two calls of the summary: $calls calls, $steps in each save",
    async ({ calls, steps, saved }) => {
      const port = await conversationWithTwoWaitingParts();
      const { saves, flush } = recordingSaves(async () => ({ steps }));

      await runCompactionJob(job(port, { run: dayWith(calls), flush }));

      expect(saves).toEqual(saved);
      expect(port.flushedThroughSeq).toBe(saved.length * TURNS_IN_A_PART);
    },
  );

  it("goes on after a part with nothing to save", async () => {
    const port = await conversationWithTwoWaitingParts();
    const { saves, flush } = recordingSaves(async (messages, { beforeWrite }) => {
      if (turnsIn(messages)[0] !== OLDEST[0]) await beforeWrite();
      return { steps: 1 };
    });

    await runCompactionJob(job(port, { run: dayWith(12), flush }));

    expect(saves).toEqual([OLDEST, MIDDLE, NEWEST]);
    expect(port.flushedThroughSeq).toBe(30);
  });

  it("passes a part without messages and needs no call for it", async () => {
    const port = await conversationWithTwoWaitingParts();
    leaveNoMessagesInTheOldest(port);
    const { saves, flush } = recordingSaves(async () => ({ steps: 5 }));

    await runCompactionJob(job(port, { run: dayWith(5), flush }));

    expect(saves).toEqual([MIDDLE]);
    expect(port.flushedThroughSeq).toBe(20);
  });

  it.each([
    { when: "before it has written", writes: false, savedThrough: 0 },
    { when: "after it has written", writes: true, savedThrough: 10 },
  ])(
    "tries no newer part when the save of the oldest fails $when",
    async ({ writes, savedThrough }) => {
      const port = await conversationWithTwoWaitingParts();
      const { saves, flush } = recordingSaves(async (_messages, { beforeWrite }) => {
        if (writes) await beforeWrite();
        throw new Error("flush provider down");
      });

      const outcome = await runCompactionJob(job(port, { run: dayWith(12), flush }));

      expect(saves).toEqual([OLDEST]);
      expect(port.flushedThroughSeq).toBe(savedThrough);
      expect(outcome).toMatchObject({ status: "committed", kind: "summary" });
    },
  );

  it("starts no further save once the athlete has written", async () => {
    const port = await conversationWithTwoWaitingParts();
    const controller = new AbortController();
    const { saves, flush } = recordingSaves(async () => {
      controller.abort();
      return { steps: 1 };
    });

    const outcome = await runCompactionJob(
      job(port, { run: dayWith(12, { signal: controller.signal }), flush }),
    );

    expect(saves).toEqual([OLDEST]);
    expect(port.flushedThroughSeq).toBe(10);
    expect(outcome).toEqual({ status: "aborted" });
  });

  it("starts inside a part when an earlier job saved its beginning and wrote no summary", async () => {
    const port = conversation(14);
    const summaryFails = async () => {
      throw new EpisodeSummaryFailedError("audit");
    };
    await runCompactionJob(job(port, { run: dayWith(12), summarize: summaryFails }));
    expect(port.committed).toEqual([]);
    expect(port.flushedThroughSeq).toBe(8);
    port.entries.push(...Array.from({ length: 6 }, (_, index) => turn(15 + index)));
    await runCompactionJob(job(port, { run: dayWith(0) }));
    port.entries.push(...Array.from({ length: 10 }, (_, index) => turn(21 + index)));
    expect(port.committed).toMatchObject([{ firstSeq: 1, lastSeq: 10 }]);
    const { saves, flush } = recordingSaves(async () => ({ steps: 5 }));

    await runCompactionJob(job(port, { run: dayWith(12), flush }));

    expect(saves).toEqual([[9, 10], MIDDLE]);
    expect(port.flushedThroughSeq).toBe(20);
  });

  it("reads parts together, and skips none, where it no longer knows the border between them", async () => {
    const port = await conversationWithTwoWaitingParts();
    const read = port.read.bind(port);
    port.read = async () => {
      const snapshot = await read();
      return { ...snapshot, episodes: snapshot.episodes.slice(-1) };
    };
    const { saves, flush } = recordingSaves(async () => ({ steps: 1 }));

    await runCompactionJob(job(port, { run: dayWith(12), flush }));

    expect(saves).toEqual([[1, 20], NEWEST]);
    expect(port.flushedThroughSeq).toBe(30);
  });
});

describe("a shortening that needs a second job", () => {
  const wholeSave: Save = async () => ({ steps: 5 });
  const breaksOffAfterItHasWritten: Save = async (_messages, options) => {
    await options.beforeWrite();
    for (let step = 0; step < 4; step += 1) options.onStepFinish();
    throw new Error("flush provider down");
  };
  const endsWhenTheAthleteWrites: Save = async () => {
    scheduler.turnStarted();
    return { steps: 5 };
  };
  const failsOnce = [false];
  let today = { date: "1998-03-02", calls: 12 };
  let scheduler: ConversationCompactionScheduler;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    scheduler.stop();
  });

  async function firstJobOf(
    port: MemoryConversation,
    calls: number,
    { firstSave = wholeSave, summaries = failsOnce } = {},
  ) {
    today = { date: "1998-03-02", calls };
    scheduler = new ConversationCompactionScheduler({
      localDay: () => today.date,
      modelCallsOn: () => MAINTENANCE_MODEL_CALLS_PER_DAY - today.calls,
      onError: vi.fn(),
    });
    const summariesWork = [...summaries];
    const { saves, flush } = recordingSaves((messages, options) =>
      (saves.length === 1 ? firstSave : wholeSave)(messages, options),
    );
    const coach: CompactionRunner = (context) =>
      runCompactionJob(
        job(port, {
          run: context,
          flush,
          summarize: async (_entries, _signal, chargeModelCall) => {
            if (!chargeModelCall()) throw new MaintenanceBudgetExhaustedError();
            if (summariesWork.shift() === false) throw new EpisodeSummaryFailedError("audit");
            return { text: "## Athlete Profile\n- summary", model: "stub-compact" };
          },
        }),
      );
    scheduler.attach(coach);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(0);
    return { saves, coach };
  }

  const triesAgain = () => vi.advanceTimersByTimeAsync(60_000);

  it.each([
    { when: "saved an older part", calls: 11, firstSave: wholeSave },
    {
      when: "broke off the save of an older part after it had written",
      calls: 11,
      firstSave: breaksOffAfterItHasWritten,
    },
  ])(
    "keeps the calls of the summary when the first job $when and its summary failed",
    async ({ calls, firstSave }) => {
      const port = await conversationWithTwoWaitingParts();
      const { saves } = await firstJobOf(port, calls, { firstSave });
      expect(port.committed).toHaveLength(2);

      await triesAgain();

      expect(saves).toEqual([OLDEST]);
      expect(port.flushedThroughSeq).toBe(10);
      expect(port.committed[2]).toMatchObject({ lastSeq: 30, kind: "summary" });
    },
  );

  it("keeps the calls of the summary when the athlete wrote just when the save of an older part ended", async () => {
    const port = await conversationWithTwoWaitingParts();
    const { saves } = await firstJobOf(port, 10, {
      firstSave: endsWhenTheAthleteWrites,
      summaries: [],
    });
    expect(port.committed).toHaveLength(2);

    scheduler.turnEnded();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(saves).toEqual([OLDEST]);
    expect(port.committed[2]).toMatchObject({ lastSeq: 30, kind: "summary" });
  });

  it("keeps the calls of the summary after a change of the coach", async () => {
    const port = await conversationWithTwoWaitingParts();
    const { saves, coach } = await firstJobOf(port, 11);
    scheduler.attach(coach);

    await triesAgain();

    expect(saves).toEqual([OLDEST]);
    expect(port.committed[2]).toMatchObject({ lastSeq: 30, kind: "summary" });
  });

  it("saves the rest with the calls of one save when no part had waited", async () => {
    const port = conversation(14);
    const { saves } = await firstJobOf(port, 11);
    expect(saves).toEqual([[1, 8]]);
    port.entries.push(...Array.from({ length: 6 }, (_, index) => turn(15 + index)));

    await triesAgain();

    expect(saves).toEqual([
      [1, 8],
      [9, 10],
    ]);
    expect(port.committed).toMatchObject([{ firstSeq: 1, lastSeq: 10 }]);
  });

  it("asks only for the calls of one save when the older part had no messages", async () => {
    const port = await conversationWithTwoWaitingParts();
    leaveNoMessagesInTheOldest(port);
    const { saves } = await firstJobOf(port, 7, {
      firstSave: async () => {
        throw new Error("flush provider down");
      },
    });
    expect(port.flushedThroughSeq).toBe(OLDEST[1]);

    await triesAgain();

    expect(saves).toEqual([MIDDLE, MIDDLE]);
  });

  it("asks only for the calls of one save again on a new day", async () => {
    const port = await conversationWithTwoWaitingParts();
    const { saves } = await firstJobOf(port, 11);
    today = { date: "1998-03-03", calls: 5 };

    await triesAgain();

    expect(saves).toEqual([OLDEST, MIDDLE]);
  });

  it("asks only for the calls of one save again in the next shortening of the same day", async () => {
    const port = await conversationWithTwoWaitingParts();
    const { saves } = await firstJobOf(port, 12, {
      firstSave: async () => ({ steps: 1 }),
      summaries: [],
    });
    expect(saves).toEqual([OLDEST, MIDDLE]);
    expect(port.committed).toHaveLength(3);
    port.entries.push(...Array.from({ length: TURNS_IN_A_PART }, (_, index) => turn(31 + index)));

    scheduler.request();
    await vi.advanceTimersByTimeAsync(0);

    expect(saves).toEqual([OLDEST, MIDDLE, NEWEST]);
  });
});
