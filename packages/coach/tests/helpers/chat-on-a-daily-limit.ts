import { join } from "node:path";
import { Memory, usageLedgerPort } from "@enduragent/core";
import type { ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { expect, vi } from "vitest";
import type { ChatRoute } from "../../../engine/tests/helpers/coach-routes.js";
import { FLUSH_ROUTES } from "../../../engine/tests/helpers/flush-routes.js";
import { linesStoredIn } from "../../../engine/tests/helpers/repeating-ai.js";
import type {
  ScriptedCall,
  ScriptedModel,
} from "../../../engine/tests/helpers/scripted-cli-programs.js";
import {
  abortable,
  DAY_MS,
  episodes,
  FIRST_DAY_MS,
  messageText,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  type Clock,
  type ContinuousCoach,
  type SeedTurn,
} from "./continuous-coach.js";

const CALLS_A_DAY = 12;
const TURNS_OF_A_LONG_CHAT = 50;
const TURNS_THAT_FILL_THE_CHAT_AGAIN = 30;

export type SaveRoute = (typeof FLUSH_ROUTES)[number];

export interface NewFact {
  readonly said: string;
  readonly note: string;
  readonly call: ScriptedCall;
}

export function fiveNewFacts(name: string, section = "medical-history"): NewFact[] {
  const decisions = [1, 2, 3, 4].map((week) => {
    const note = `Easy week ${week} for ${name}`;
    const input = { date: "1998-03-02", kind: "decision", text: note };
    return {
      said: `I ride easy in week ${week} because of ${name}.`,
      note,
      call: { name: "ledger_append", input },
    };
  });
  const note = `- No ibuprofen for ${name} (athlete, 1998-03-02)`;
  const allergy = {
    said: `I am allergic to ibuprofen, so I take none for ${name}.`,
    note,
    call: { name: "memory_write", input: { section, content: note } },
  };
  return [...decisions, allergy];
}

export const notesOf = (facts: readonly NewFact[]): string[] => facts.map(({ note }) => note);

class SavesOneFactInEachStep implements ScriptedModel {
  private readonly unsaved: NewFact[];

  constructor(facts: readonly NewFact[]) {
    this.unsaved = [...facts];
  }

  sessionIsShortened(): boolean {
    return false;
  }

  write(context: string): readonly ScriptedCall[] {
    const next = this.unsaved.findIndex(({ said }) => context.includes(said));
    return next < 0 ? [] : this.unsaved.splice(next, 1).map(({ call }) => call);
  }

  read(): void {}
}

class MakesOneCallInEachStep implements ScriptedModel {
  shown = "";
  readonly answers: string[] = [];
  private readonly calls: ScriptedCall[];

  constructor(calls: readonly ScriptedCall[]) {
    this.calls = [...calls];
  }

  sessionIsShortened(): boolean {
    return false;
  }

  write(context: string): readonly ScriptedCall[] {
    if (this.shown === "") this.shown = context;
    return this.calls.splice(0, 1);
  }

  read(_call: ScriptedCall, answer: string): void {
    this.answers.push(answer);
  }
}

export interface HangingSave {
  readonly save: number;
  readonly savedBefore: readonly NewFact[];
}

export interface FirstJob {
  readonly firstSave?: "ends when the athlete writes";
  readonly secondSave?: "fails" | "hangs";
  readonly summary?: "fails" | "hangs";
}

class SavingProvider extends StubProvider {
  answerInChat:
    | ((options: ModelTransportRequest["options"]) => Promise<GenerateResult>)
    | undefined;
  hangsIn: HangingSave | undefined;
  firstJob: FirstJob = {};
  hangs = false;

  constructor(
    public route: SaveRoute,
    private readonly facts: readonly NewFact[],
  ) {
    super();
  }

  override generate(request: ModelTransportRequest): Promise<GenerateResult> {
    const { options } = request;
    if (options.caller === "chat" && this.answerInChat !== undefined) {
      this.requests.push(request);
      return this.answerInChat(options);
    }
    if (options.caller !== "flush") return super.generate(request);
    this.requests.push(request);
    if (this.calls("flush").length === this.hangsIn?.save) {
      return this.hang(options, this.hangsIn.savedBefore);
    }
    const { firstSave, secondSave } = this.firstJob;
    if (this.calls("flush").length === 2 && secondSave !== undefined) {
      return secondSave === "hangs"
        ? this.hang(options, [])
        : Promise.reject(new Error("The AI is overloaded."));
    }
    const answer = this.route.llmFor(new SavesOneFactInEachStep(this.facts)).generate(options);
    if (this.calls("flush").length > 1 || firstSave === undefined) return answer;
    return answer.then(async (saved) => {
      await this.hang(options, []).catch(() => undefined);
      return saved;
    });
  }

  private async hang(
    { tools, signal }: ModelTransportRequest["options"],
    savedBefore: readonly NewFact[],
  ): Promise<GenerateResult> {
    for (const { call } of savedBefore) {
      await tools?.[call.name]?.execute?.(call.input, { toolCallId: call.name, messages: [] });
    }
    this.hangs = true;
    return abortable(signal);
  }
}

export class ChatOnADailyLimit {
  readonly provider: SavingProvider;
  readonly clock: Clock = { ms: FIRST_DAY_MS };
  private running: ContinuousCoach | undefined;
  private readonly killed: ContinuousCoach[] = [];

  constructor(
    private readonly root: string,
    private readonly facts: readonly NewFact[],
    route: SaveRoute = FLUSH_ROUTES[0],
    private readonly storePath = join(root, "store.sqlite"),
  ) {
    this.provider = new SavingProvider(route, facts);
  }

  get coach(): ContinuousCoach {
    if (this.running === undefined) throw new Error("the app is not running");
    return this.running;
  }

  async start(): Promise<void> {
    this.running = await openContinuousCoach({
      root: this.root,
      storePath: this.storePath,
      clock: this.clock,
      provider: this.provider,
    });
  }

  async close(): Promise<void> {
    const { running } = this;
    this.running = undefined;
    await running?.close();
    for (const coach of this.killed.splice(0)) await coach.close();
  }

  async isKilledAndStartsAgain(): Promise<void> {
    this.killed.push(this.coach);
    await this.start();
  }

  async restart(route: SaveRoute = this.provider.route): Promise<void> {
    await this.close();
    this.provider.route = route;
    await this.start();
  }

  leaveCallsForToday(left: number): void {
    if (left === CALLS_A_DAY) return;
    usageLedgerPort(this.root).append({
      ts: this.clock.ms,
      kind: "generate",
      provider: "stub",
      model: "stub-model",
      durationMs: 1,
      caller: "compact",
      chatId: "desktop",
      steps: CALLS_A_DAY - left,
    });
  }

  nextDay(): void {
    this.daysLater(1);
  }

  daysLater(days: number): void {
    const day = Math.floor((this.clock.ms - FIRST_DAY_MS) / DAY_MS) + days;
    this.clock.ms = FIRST_DAY_MS + day * DAY_MS;
  }

  async say(turns: readonly SeedTurn[]): Promise<void> {
    await seedTurns(this.coach, this.clock, turns, `said-${this.clock.ms}`);
  }

  async athleteSays(facts: readonly NewFact[]): Promise<void> {
    await this.say(facts.map(({ said }) => ({ athlete: said, coach: "Good to know." })));
  }

  async aLongChatStartsWith(facts: readonly NewFact[]): Promise<void> {
    await this.athleteSays(facts);
    await this.goesOn();
  }

  async athleteAsks(
    message: string,
    { answer }: ChatRoute,
    calls: readonly ScriptedCall[] = [],
  ): Promise<{ readonly shown: string; readonly answers: readonly string[] }> {
    const ai = new MakesOneCallInEachStep(calls);
    let instructions = "";
    this.provider.answerInChat = (options) =>
      answer(ai, options, (text) => {
        instructions = text;
      });
    await this.coach.engine.chat({ chatId: "desktop", message });
    return { shown: `${instructions}\n${ai.shown}`, answers: ai.answers };
  }

  async goesOn(turns = TURNS_OF_A_LONG_CHAT): Promise<void> {
    const label = `rides-${this.clock.ms}`;
    await seedTurns(this.coach, this.clock, syntheticTurns(turns, label), label);
  }

  async isShortened(): Promise<string[]> {
    const { repository, timeline } = this.coach;
    const before = (await episodes(repository)).length;
    await this.goesOn(TURNS_THAT_FILL_THE_CHAT_AGAIN);
    timeline.compaction.request();
    await vi.waitFor(
      async () => expect((await episodes(repository)).length).toBeGreaterThan(before),
      { timeout: 20_000 },
    );
    await timeline.compaction.settled();
    return (await episodes(repository)).slice(before).map(({ kind }) => kind);
  }

  async isShortenedUntilASaveHangs(hangsIn: HangingSave): Promise<void> {
    const { provider } = this;
    const { repository, timeline } = this.coach;
    const before = (await episodes(repository)).length;
    provider.hangsIn = hangsIn;
    await this.goesOn(TURNS_THAT_FILL_THE_CHAT_AGAIN);
    timeline.compaction.request();
    await vi.waitFor(
      async () => expect(provider.hangs || (await episodes(repository)).length > before).toBe(true),
      { timeout: 20_000 },
    );
    expect(this.savesTried()).toBe(hangsIn.save);
    provider.hangsIn = undefined;
  }

  async isShortenedInASecondJob(
    firstJob: FirstJob,
    summaries: readonly string[],
    meanwhile: () => Promise<void>,
  ): Promise<string[]> {
    const { provider } = this;
    const { repository, timeline } = this.coach;
    const before = (await episodes(repository)).length;
    const stops = async (how: "fails" | "hangs", signal: AbortSignal | undefined) => {
      provider.hangs = how === "hangs";
      if (how === "hangs") return abortable<never>(signal);
      throw new Error("The AI is overloaded.");
    };
    let failed = false;
    const later = [...summaries];
    provider.answers.compact = async ({ options }) => {
      if (firstJob.summary === undefined || provider.calls("compact").length > 1) {
        return later.shift() ?? "";
      }
      failed = firstJob.summary === "fails";
      return stops(firstJob.summary, options.signal);
    };
    provider.firstJob = firstJob;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await this.goesOn(TURNS_THAT_FILL_THE_CHAT_AGAIN);
      timeline.compaction.request();
      await vi.waitFor(() => expect(provider.hangs || failed).toBe(true), { timeout: 20_000 });
      await meanwhile();
      await vi.waitFor(
        async () => {
          await vi.advanceTimersByTimeAsync(5_000);
          expect((await episodes(repository)).length).toBeGreaterThan(before);
        },
        { timeout: 20_000 },
      );
      await timeline.compaction.settled();
    } finally {
      vi.useRealTimers();
      provider.firstJob = {};
      provider.answers.compact = undefined;
    }
    return (await episodes(repository)).slice(before).map(({ kind }) => kind);
  }

  async replacedUpTo(): Promise<number> {
    return (await episodes(this.coach.repository)).at(-1)?.lastSeq ?? 0;
  }

  async savedUpTo(): Promise<number> {
    return (await this.coach.repository.readContextState())?.flushedThroughSeq ?? 0;
  }

  savesTried(): number {
    return this.provider.calls("flush").length;
  }

  textsOfTheSaves(): string[] {
    return this.provider
      .calls("flush")
      .map(({ options }) =>
        (options.messages ?? []).map(({ content }) => messageText(content)).join("\n"),
      );
  }

  textOfTheLastSave(): string {
    return this.textsOfTheSaves().at(-1) ?? "";
  }

  notesKept(): string[] {
    const stored = this.notesLineByLine().join("\n");
    return notesOf(this.facts).filter((note) => stored.includes(note));
  }

  notesLineByLine(): string[] {
    const memory = new Memory(this.root);
    const events = memory
      .readEventsRaw()
      .split("\n")
      .filter((line) => line !== "");
    const sections = new Set(this.facts.flatMap(({ call }) => call.input.section ?? []));
    return [
      ...events.map((line) => (JSON.parse(line) as { readonly text: string }).text),
      ...[...sections].flatMap((section) => linesStoredIn(memory, String(section))),
    ];
  }
}
