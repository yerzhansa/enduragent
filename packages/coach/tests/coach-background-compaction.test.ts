import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usageLedgerPort } from "@enduragent/core";
import type { AthleteDataReaderPort } from "@enduragent/engine";
import { SYSTEM_PROMPT_CACHE_BOUNDARY } from "../../engine/src/agent/system-prompt.js";
import {
  abortable,
  DAY_MS,
  episodes,
  episodeText,
  FIRST_DAY_MS,
  messageText,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
} from "./helpers/continuous-coach.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function signal(): { readonly promise: Promise<void>; readonly fire: () => void } {
  let fire!: () => void;
  const promise = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { promise, fire };
}

async function open(
  provider: StubProvider,
  options: { readonly debounceMs?: number; readonly athleteData?: AthleteDataReaderPort } = {},
) {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
    ...options,
  });
  cleanups.push(() => coach.close());
  return { root, clock, coach };
}

const athleteData: AthleteDataReaderPort = {
  getAthlete: async () => ({
    ok: true,
    value: {
      id: "a1",
      name: "Synthetic Athlete",
      icuFtp: 250,
      icuWeight: 70,
      sportSettings: [{ types: ["Ride"], ftp: 250, lthr: 152, maxHr: 185 }],
    },
  }),
  listWellness: async () => ({
    ok: true,
    value: [
      {
        id: "1998-03-01",
        fitness: 52,
        fatigue: 60,
        hrv: 66,
        restingHR: 45,
        sleepSecs: 28_800,
        weight: null,
        sleepQuality: null,
      },
    ],
  }),
  listActivities: async () => ({ ok: true, value: [] }),
  getActivity: async () => ({ ok: false, error: "not_found", message: "synthetic" }),
  getStreams: async () => ({ ok: false, error: "not_found", message: "synthetic" }),
  listCalendar: async () => ({ ok: true, value: [] }),
  freshness: () => undefined,
} as unknown as AthleteDataReaderPort;

describe("background compaction of the desktop conversation", () => {
  it("a turn never waits for a slow summarizer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const provider = new StubProvider();
    const started = signal();
    let slowDone = false;
    let summaries = 0;
    provider.answers.compact = async () => {
      summaries += 1;
      if (summaries === 1) {
        started.fire();
        await new Promise((resolve) => setTimeout(resolve, 60_000));
        slowDone = true;
      }
      return episodeText(`EPISODE-${summaries}`);
    };
    const { clock, coach } = await open(provider);
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    coach.timeline.compaction.request();
    await vi.advanceTimersByTimeAsync(0);
    await started.promise;

    const reply = await coach.engine.chat({ chatId: "desktop", message: "Quick check-in." });

    expect(reply.text).toBe("A short synthetic coaching reply.");
    expect(slowDone).toBe(false);
    expect(await episodes(coach.repository)).toEqual([]);
    expect(provider.calls("compact")[0]?.options.signal?.aborted).toBe(true);
    const sent = JSON.stringify(provider.calls("chat")[0]?.options.messages);
    expect(sent).not.toContain("[Earlier in this conversation]");
    expect(sent).toContain("Quick check-in.");

    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1));
    expect(slowDone).toBe(true);
  });

  it("a new athlete turn aborts the job, which reschedules and commits after the turn", async () => {
    const provider = new StubProvider();
    const started = signal();
    let attempts = 0;
    provider.answers.compact = (request) => {
      attempts += 1;
      if (attempts > 1) return episodeText("EPISODE-AFTER-TURN");
      started.fire();
      return abortable<string>(request.options.signal);
    };
    const { clock, coach } = await open(provider, { debounceMs: 0 });
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    coach.timeline.compaction.request();
    await started.promise;

    await coach.engine.chat({ chatId: "desktop", message: "Can we move Saturday's ride?" });
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1));

    const [aborted, rerun] = provider.calls("compact");
    const chat = provider.calls("chat")[0];
    expect(aborted?.options.signal?.aborted).toBe(true);
    expect(provider.maxInFlight).toBe(1);
    expect(provider.requests.indexOf(rerun!)).toBeGreaterThan(provider.requests.indexOf(chat!));
    const [episode] = await episodes(coach.repository);
    expect(episode?.text).toContain("EPISODE-AFTER-TURN");
    const turn = await coach.repository.readNewestModelEntryOfKind("turn", 1);
    expect(turn?.displayJson).toContain("Can we move Saturday's ride?");
    expect(episode!.lastSeq).toBeLessThan(turn!.seq);
    expect(JSON.stringify(rerun?.options.messages)).not.toContain("Can we move Saturday's ride?");
  });

  it("never flushes the same messages again after a restart between flush and commit (issue 467)", async () => {
    const root = tempRoot(cleanups);
    const storePath = join(root, "store.sqlite");
    const clock: Clock = { ms: FIRST_DAY_MS };
    const before = new StubProvider();
    const summarizing = signal();
    before.answers.compact = (request) => {
      summarizing.fire();
      return abortable<string>(request.options.signal);
    };
    const first = await openContinuousCoach({ root, storePath, clock, provider: before });
    await seedTurns(first, clock, syntheticTurns(80, "early"), "early");
    first.timeline.compaction.request();
    await summarizing.promise;
    const flushedBefore = (await first.repository.readContextState())?.flushedThroughSeq ?? 0;
    expect(before.calls("flush")).toHaveLength(1);
    expect(flushedBefore).toBeGreaterThan(0);
    await first.close();

    const after = new StubProvider();
    const second = await openContinuousCoach({ root, storePath, clock, provider: after });
    cleanups.push(() => second.close());
    await vi.waitFor(async () => expect(await episodes(second.repository)).toHaveLength(1));

    expect({
      flushesAfterRestart: after.calls("flush").length,
      summariesAfterRestart: after.calls("compact").length,
    }).toEqual({ flushesAfterRestart: 0, summariesAfterRestart: 1 });
    const [episode] = await episodes(second.repository);
    expect(episode).toMatchObject({ firstSeq: 1, lastSeq: flushedBefore, kind: "summary" });
    expect((await second.repository.readContextState())?.flushedThroughSeq).toBe(flushedBefore);
  });

  it("moves the flush watermark at the flush's first memory write, so a kill before the flush returns flushes nothing twice (TL-3)", async () => {
    const root = tempRoot(cleanups);
    const storePath = join(root, "store.sqlite");
    const clock: Clock = { ms: FIRST_DAY_MS };
    const before = new StubProvider();
    const wrote = signal();
    before.answers.flush = async (request) => {
      const tools = request.options.tools as
        | Record<string, { execute?: (input: unknown, options: never) => Promise<unknown> }>
        | undefined;
      await tools?.memory_write?.execute?.(
        { section: "goals", content: "Ride a hilly century in June." },
        {} as never,
      );
      wrote.fire();
      return abortable<string>(request.options.signal);
    };
    const killed = await openContinuousCoach({ root, storePath, clock, provider: before });
    cleanups.push(() => killed.close());
    await seedTurns(killed, clock, syntheticTurns(80, "early"), "early");
    killed.timeline.compaction.request();
    await wrote.promise;
    const flushedAtKill = (await killed.repository.readContextState())?.flushedThroughSeq ?? 0;

    const after = new StubProvider();
    const restarted = await openContinuousCoach({ root, storePath, clock, provider: after });
    cleanups.push(() => restarted.close());
    await vi.waitFor(async () => expect(await episodes(restarted.repository)).toHaveLength(1));

    expect({ flushedAtKill, flushesAfterRestart: after.calls("flush").length }).toEqual({
      flushedAtKill: (await episodes(restarted.repository))[0]?.lastSeq,
      flushesAfterRestart: 0,
    });
  });

  it("sends the request in the order of ADR-0093 §2.3 with block 2 byte-identical on the same day", async () => {
    const provider = new StubProvider();
    const { clock, coach } = await open(provider, { athleteData });
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    coach.timeline.compaction.request();
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1));
    await coach.timeline.compaction.settled();
    clock.ms += 3_600_000;
    await coach.repository.insertEntries([
      {
        id: "card-1",
        kind: "card",
        occurredAtMs: clock.ms,
        localDay: "1998-03-02",
        displayJson: JSON.stringify({ kind: "card", title: "Ride debrief" }),
        modelJson: JSON.stringify([
          { role: "system", content: "[Card 2 Mar 10:30] Ride debrief: steady endurance ride." },
        ]),
        modelTokens: 20,
        source: "live",
      },
    ]);

    await coach.engine.chat({ chatId: "desktop", message: "First question today." });
    clock.ms += 600_000;
    await coach.engine.chat({ chatId: "desktop", message: "Second question today." });

    const [one, two] = provider.calls("chat");
    const split = (system: string | undefined) => {
      const text = system ?? "";
      const boundary = text.indexOf(SYSTEM_PROMPT_CACHE_BOUNDARY);
      return { block1: text.slice(0, boundary), block2: text.slice(boundary) };
    };
    const first = split(one?.options.system);
    const second = split(two?.options.system);
    expect(second.block1).toContain("# One Continuous Conversation");
    expect(second.block2).not.toContain("# One Continuous Conversation");
    expect(second.block2).toContain("# Training context (last 14 days, as of 1998-03-02)");
    expect(second.block2).not.toContain("# Athlete Profile & Latest Wellness");
    expect(second.block2.indexOf("# Athlete Context")).toBeLessThan(
      second.block2.indexOf("# Training context"),
    );
    expect(second.block1).toBe(first.block1);
    expect(second.block2).toBe(first.block2);

    const messages = (two?.options.messages ?? []) as ModelMessage[];
    const [episode] = await episodes(coach.repository);
    const tail = await coach.repository.readModelEntries(episode!.lastSeq);
    const expectedTail = tail.flatMap((entry) =>
      (JSON.parse(entry.modelJson ?? "[]") as { role: string; content: unknown }[]).map((line) => ({
        role: line.role,
        content: messageText(line.content),
      })),
    );
    expect(messages[0]?.role).toBe("system");
    expect(messageText(messages[0]?.content)).toBe(
      `[Earlier in this conversation]\n\n[2 Mar 1998]\n${episode!.text}`,
    );
    expect(messageText(messages[0]?.content)).toBe(
      messageText(((one?.options.messages ?? []) as ModelMessage[])[0]?.content),
    );
    expect(
      messages.slice(1, -1).map((message) => ({
        role: message.role,
        content: messageText(message.content),
      })),
    ).toEqual(expectedTail.slice(0, -2));
    expect(expectedTail).toContainEqual({
      role: "system",
      content: "[Card 2 Mar 10:30] Ride debrief: steady endurance ride.",
    });
    const last = messages.at(-1);
    expect(last?.role).toBe("user");
    expect(messageText(last?.content)).toMatch(/^Second question today\.\nCurrent time: /u);
  });

  it("keeps the 12-call daily maintenance budget across a restart on the same local day", async () => {
    const root = tempRoot(cleanups);
    const storePath = join(root, "store.sqlite");
    const clock: Clock = { ms: FIRST_DAY_MS };
    const before = new StubProvider();
    const first = await openContinuousCoach({
      root,
      storePath,
      clock,
      provider: before,
      debounceMs: 0,
    });
    await seedTurns(first, clock, syntheticTurns(600, "early"), "early");
    first.timeline.compaction.request();
    await vi.waitFor(
      async () =>
        expect((await episodes(first.repository)).map((episode) => episode.kind)).toContain(
          "digest",
        ),
      { timeout: 30_000 },
    );
    await first.timeline.compaction.settled();
    expect(before.requests).toHaveLength(12);
    await first.close();

    const after = new StubProvider();
    const second = await openContinuousCoach({
      root,
      storePath,
      clock,
      provider: after,
      debounceMs: 0,
    });
    cleanups.push(() => second.close());
    const committed = (await episodes(second.repository)).length;
    await seedTurns(second, clock, syntheticTurns(80, "later"), "later");
    second.timeline.compaction.request();
    await vi.waitFor(
      async () => expect((await episodes(second.repository)).length).toBeGreaterThan(committed),
      { timeout: 10_000 },
    );
    await second.timeline.compaction.settled();
    expect(after.requests).toEqual([]);
    const sameDay = (await episodes(second.repository)).slice(committed);
    expect(new Set(sameDay.map((episode) => episode.kind))).toEqual(new Set(["digest"]));

    const beforeNextDay = (await episodes(second.repository)).length;
    clock.ms = FIRST_DAY_MS + DAY_MS;
    await seedTurns(second, clock, syntheticTurns(80, "next"), "next");
    second.timeline.compaction.request();
    await vi.waitFor(
      async () =>
        expect(
          (await episodes(second.repository)).slice(beforeNextDay).map((episode) => episode.kind),
        ).toContain("summary"),
      { timeout: 10_000 },
    );
    expect(after.calls("compact").length).toBeGreaterThan(0);
  }, 60_000);

  it("counts only the desktop conversation's own calls against its 12 a day, not another chat's compaction (F3)", async () => {
    const provider = new StubProvider();
    const { root, clock, coach } = await open(provider, { debounceMs: 0 });
    const ledger = usageLedgerPort(root);
    for (let index = 0; index < 12; index += 1) {
      ledger.append({
        ts: clock.ms,
        kind: "generate",
        provider: "stub",
        model: "stub-model",
        durationMs: 1,
        caller: "compact",
        turnId: `telegram-turn-${index}`,
        steps: 1,
      });
    }
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    coach.timeline.compaction.request();
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1), {
      timeout: 10_000,
    });
    await coach.timeline.compaction.settled();

    expect({
      kinds: (await episodes(coach.repository)).map((episode) => episode.kind),
      flushes: provider.calls("flush").length,
      compactions: provider.calls("compact").length,
    }).toEqual({ kinds: ["summary"], flushes: 1, compactions: 1 });
  });

  it("spends the day's 12 maintenance calls per provider call, also after a restart", async () => {
    const root = tempRoot(cleanups);
    const storePath = join(root, "store.sqlite");
    const clock: Clock = { ms: FIRST_DAY_MS };
    const before = new StubProvider();
    before.steps.flush = 5;
    const first = await openContinuousCoach({
      root,
      storePath,
      clock,
      provider: before,
      debounceMs: 0,
    });
    await seedTurns(first, clock, syntheticTurns(600, "early"), "early");
    first.timeline.compaction.request();
    await vi.waitFor(
      async () =>
        expect((await episodes(first.repository)).map((episode) => episode.kind)).toContain(
          "digest",
        ),
      { timeout: 30_000 },
    );
    await first.timeline.compaction.settled();
    const kinds = (await episodes(first.repository)).map((episode) => episode.kind);
    expect(kinds.filter((kind) => kind === "summary")).toHaveLength(2);
    expect(before.calls("flush").map((request) => request.options.maxSteps)).toEqual([5, 5]);
    await first.close();

    const after = new StubProvider();
    const second = await openContinuousCoach({
      root,
      storePath,
      clock,
      provider: after,
      debounceMs: 0,
    });
    cleanups.push(() => second.close());
    const committed = (await episodes(second.repository)).length;
    await seedTurns(second, clock, syntheticTurns(80, "later"), "later");
    second.timeline.compaction.request();
    await vi.waitFor(
      async () => expect((await episodes(second.repository)).length).toBeGreaterThan(committed),
      { timeout: 10_000 },
    );
    await second.timeline.compaction.settled();
    expect(after.requests).toEqual([]);
  }, 60_000);

  it("records the job's model calls under the flush and compact roles and the desktop chat", async () => {
    const provider = new StubProvider();
    const { clock, coach } = await open(provider, { debounceMs: 0 });
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    coach.timeline.compaction.request();
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1));
    await coach.timeline.compaction.settled();

    expect(coach.usage().map((line) => [line.kind, line.caller, line.turnId, line.chatId])).toEqual(
      [
        ["generate", "flush", undefined, "desktop"],
        ["generate", "compact", undefined, "desktop"],
      ],
    );
  });
});
