import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCompactionJob, type CompactionJobInput } from "../src/agent/compaction-job.js";
import {
  ConversationCompactionScheduler,
  type CompactionRunContext,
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
    expect(port.flushWindows.at(-1)).toEqual([0, port.committed.at(-1)!.lastSeq]);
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
        run: run({ modelCallsLeft: () => 4, chargeModelCalls: (calls) => charged.push(calls) }),
        flush,
        summarize: async (_entries, _signal, chargeModelCall) => {
          chargeModelCall();
          return { text: "## Athlete Profile\n- summary", model: "stub-compact" };
        },
      }),
    );
    expect(flush).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ maxSteps: 4 }));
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
