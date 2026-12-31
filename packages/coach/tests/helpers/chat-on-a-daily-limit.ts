import { join } from "node:path";
import { Memory, usageLedgerPort } from "@enduragent/core";
import type { ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { expect, vi } from "vitest";
import { FLUSH_ROUTES } from "../../../engine/tests/helpers/flush-routes.js";
import type {
  ScriptedCall,
  ScriptedModel,
} from "../../../engine/tests/helpers/scripted-cli-programs.js";
import {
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

class SavingProvider extends StubProvider {
  constructor(
    private readonly route: SaveRoute,
    private readonly facts: readonly NewFact[],
  ) {
    super();
  }

  override generate(request: ModelTransportRequest): Promise<GenerateResult> {
    if (request.options.caller !== "flush") return super.generate(request);
    this.requests.push(request);
    return this.route.llmFor(new SavesOneFactInEachStep(this.facts)).generate(request.options);
  }
}

export class ChatOnADailyLimit {
  private readonly clock: Clock = { ms: FIRST_DAY_MS };
  private readonly provider: SavingProvider;
  private running: ContinuousCoach | undefined;

  constructor(
    private readonly root: string,
    private readonly facts: readonly NewFact[],
    route: SaveRoute = FLUSH_ROUTES[0],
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
      storePath: join(this.root, "store.sqlite"),
      clock: this.clock,
      provider: this.provider,
    });
  }

  async close(): Promise<void> {
    const { running } = this;
    this.running = undefined;
    await running?.close();
  }

  async restart(): Promise<void> {
    await this.close();
    await this.start();
  }

  leaveCallsForToday(left: number): void {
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
    const day = Math.floor((this.clock.ms - FIRST_DAY_MS) / DAY_MS) + 1;
    this.clock.ms = FIRST_DAY_MS + day * DAY_MS;
  }

  async athleteSays(facts: readonly NewFact[]): Promise<void> {
    const turns = facts.map(({ said }) => ({ athlete: said, coach: "Good to know." }));
    await seedTurns(this.coach, this.clock, turns, `facts-${this.clock.ms}`);
  }

  async aLongChatStartsWith(facts: readonly NewFact[]): Promise<void> {
    await this.athleteSays(facts);
    await this.goesOn(TURNS_OF_A_LONG_CHAT);
  }

  private async goesOn(turns: number): Promise<void> {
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

  async replacedUpTo(): Promise<number> {
    return (await episodes(this.coach.repository)).at(-1)?.lastSeq ?? 0;
  }

  async savedUpTo(): Promise<number> {
    return (await this.coach.repository.readContextState())?.flushedThroughSeq ?? 0;
  }

  savesTried(): number {
    return this.provider.calls("flush").length;
  }

  textOfTheLastSave(): string {
    const messages = this.provider.calls("flush").at(-1)?.options.messages ?? [];
    return messages.map(({ content }) => messageText(content)).join("\n");
  }

  notesKept(): string[] {
    const memory = new Memory(this.root);
    const sections = this.facts.flatMap(({ call }) => call.input.section ?? []).map(String);
    const stored = [memory.readEventsRaw(), ...sections.map((name) => memory.readSection(name))];
    return notesOf(this.facts).filter((note) => stored.join("\n").includes(note));
  }
}
