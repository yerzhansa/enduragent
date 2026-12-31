import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanReferenceSelection } from "@enduragent/coach-contract";
import {
  createConversationStore,
  createStoreAthleteDataReader,
  readUsageLedger,
  usageLedgerPort,
  type SubsystemLogger,
} from "@enduragent/core";
import {
  createCoachEngine,
  type AthleteDataReaderPort,
  type ChatAttachmentTurnPort,
  type EngineHostPorts,
  type ModelTransportRequest,
  type UsageLedgerLine,
} from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import {
  createCanonicalActivityReader,
  createCoachTimelineRepository,
  createTrainingHistoryReader,
  runMigrations,
  type CoachContextEpisode,
  type CoachTimelineRepository,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { cyclingSport } from "@enduragent/sport-cycling";
import { baseAgentConfig } from "../../../engine/tests/helpers/base-agent-config.js";
import { openCoachTimeline, type CoachTimelineWiring } from "../../src/coach-timeline/wiring.js";
import { coachPlanningRead, createPlanningReadService } from "../../src/planning-read-service.js";
import { IDLE_CHAT } from "./idle-chat.js";

export const DAY_MS = 86_400_000;
export const FIRST_DAY_MS = Date.parse("1998-03-02T07:00:00.000Z");

export const FIVE_HEADINGS = [
  "## Athlete Profile",
  "## Training Status",
  "## Coach Stance",
  "## Discussion Context",
  "## Pending Questions",
];

export type StubAnswer = (request: ModelTransportRequest) => Promise<string> | string;

export interface Clock {
  ms: number;
}

export function episodeText(marker: string, paddingChars = 0): string {
  const body = FIVE_HEADINGS.map((heading) => `${heading}\n- ${marker}`).join("\n");
  return paddingChars === 0 ? body : `${body}\n- ${"detail ".repeat(paddingChars / 7)}`;
}

function result(text: string, steps = 1): GenerateResult {
  return {
    text,
    finishReason: "stop",
    toolCalls: [],
    steps,
    usage: {
      inputTokens: 10,
      outputTokens: 10,
      totalTokens: 20,
      inputTokenDetails: { noCacheTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outputTokenDetails: { textTokens: 10, reasoningTokens: 0 },
    },
  };
}

export class StubProvider {
  readonly requests: ModelTransportRequest[] = [];
  readonly answers: Partial<Record<string, StubAnswer>> = {};
  readonly steps: Partial<Record<string, number>> = {};
  private episodes = 0;
  private inFlight = 0;
  maxInFlight = 0;

  calls(caller: string): ModelTransportRequest[] {
    return this.requests.filter((request) => request.options.caller === caller);
  }

  async generate(request: ModelTransportRequest): Promise<GenerateResult> {
    this.requests.push(request);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const caller = request.options.caller;
      const answer = caller === undefined ? undefined : this.answers[caller];
      const steps = Math.min(
        (caller === undefined ? undefined : this.steps[caller]) ?? 1,
        request.options.maxSteps ?? Number.POSITIVE_INFINITY,
      );
      if (answer !== undefined) return result(await answer(request), steps);
      if (caller === "compact") {
        this.episodes += 1;
        return result(episodeText(`EPISODE-${this.episodes}`), steps);
      }
      if (caller === "flush") return result("Nothing new to save.", steps);
      return result("A short synthetic coaching reply.", steps);
    } finally {
      this.inFlight -= 1;
    }
  }
}

export function abortable<T>(signal: AbortSignal | undefined): Promise<T> {
  return new Promise<T>((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export interface ContinuousCoach {
  readonly engine: ReturnType<typeof createCoachEngine>;
  readonly timeline: CoachTimelineWiring;
  readonly repository: CoachTimelineRepository;
  readonly store: SqlStore & MigratorStore;
  readonly chatStore: EngineHostPorts["chatStore"];
  usage(): readonly UsageLedgerLine[];
  replaceEngine(): void;
  close(): Promise<void>;
}

export interface ContinuousCoachInput {
  readonly root: string;
  readonly storePath: string;
  readonly clock: Clock;
  readonly provider: StubProvider;
  readonly debounceMs?: number;
  readonly eraseRetryMs?: number;
  readonly athleteData?: AthleteDataReaderPort;
  readonly chatAttachments?: ChatAttachmentTurnPort;
  readonly logger?: Pick<SubsystemLogger, "debug" | "warn">;
  readonly planningCleanup?: () => Promise<void>;
}

export function tempRoot(cleanups: (() => void | Promise<void>)[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "coach-continuous-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

export async function openContinuousCoach(input: ContinuousCoachInput): Promise<ContinuousCoach> {
  const store = openSqliteStorage(input.storePath);
  await runMigrations(store, MIGRATIONS);
  const repository = createCoachTimelineRepository(store);
  const now = () => input.clock.ms;
  const jsonl = createConversationStore(input.root, 0, { platform: process.platform });
  const timeline = await openCoachTimeline({
    chat: IDLE_CHAT,
    root: input.root,
    platform: process.platform,
    store,
    timezone: () => "UTC",
    now,
    compactionDebounceMs: input.debounceMs,
    eraseRetryMs: input.eraseRetryMs,
    logger: input.logger ?? { debug: () => undefined, warn: () => undefined },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => input.planningCleanup ?? (async () => undefined),
    attachmentCleanup: async () => undefined,
  });
  const ports = baseAgentConfig(input.root);
  const chatStore = timeline.route(jsonl);
  const storeReader = createStoreAthleteDataReader({
    snapshot: () => undefined,
    canonicalActivities: createCanonicalActivityReader(store),
    trainingHistory: createTrainingHistoryReader(store),
    clockNow: now,
  });
  const createEngine = () =>
    createCoachEngine({
      sport: cyclingSport,
      ports: {
        ...ports,
        now,
        config: { ...ports.config, session: { ...ports.config.session, timezone: "UTC" } },
        chatStore,
        conversationSearch: timeline.conversationSearch,
        transcriptWriter: chatStore,
        coachDecisions: chatStore,
        usage: usageLedgerPort(input.root),
        planningRead: coachPlanningRead(createPlanningReadService({ store, timezone: "UTC", now })),
        platform: { ...ports.platform, athleteData: input.athleteData ?? storeReader },
        modelTransportDecorator: () => ({
          generate: (request) => input.provider.generate(request),
        }),
        ...(input.chatAttachments === undefined ? {} : { chatAttachments: input.chatAttachments }),
      },
    });
  let engine = createEngine();
  const replaced: (typeof engine)[] = [];
  await timeline.start();
  return {
    get engine() {
      return engine;
    },
    timeline,
    repository,
    store,
    chatStore,
    usage: () => readUsageLedger(input.root).lines,
    replaceEngine() {
      replaced.push(engine);
      engine = createEngine();
    },
    async close() {
      await timeline.stop();
      for (const each of [...replaced, engine]) await each.settle?.();
      await store.close();
    },
  };
}

export interface SeedTurn {
  readonly athlete: string;
  readonly coach: string;
  readonly planReference?: PlanReferenceSelection;
}

export interface SeededCoach {
  readonly timeline: {
    readonly conversation: Pick<
      CoachTimelineWiring["conversation"],
      "appendTurn" | "appendTurnRecord"
    >;
  };
}

export async function seedTurns(
  coach: SeededCoach,
  clock: Clock,
  turns: readonly SeedTurn[],
  label: string,
): Promise<void> {
  for (const [index, turn] of turns.entries()) {
    const turnId = `${label}-${index}`;
    const completedAt = new Date(clock.ms).toISOString();
    coach.timeline.conversation.appendTurn(
      turn.athlete,
      turn.coach,
      {
        templateHash: "template",
        assembledHash: "assembled",
        provider: "stub",
        model: "stub-model",
        lineageVersion: "1",
      },
      turnId,
    );
    await coach.timeline.conversation.appendTurnRecord("turn-completed", {
      chatId: "desktop",
      turnId,
      completedAt,
      athleteText: turn.athlete,
      coachText: turn.coach,
      ...(turn.planReference === undefined ? {} : { planReference: turn.planReference }),
    });
    clock.ms += 60_000;
  }
}

export function syntheticTurns(count: number, label: string, size = 1_000): SeedTurn[] {
  return Array.from({ length: count }, (_, index) => ({
    athlete: `${label} question ${index}: how should the next ride go? ${"a".repeat(size / 5)}`,
    coach: `${label} answer ${index}: keep it steady and easy. ${"c".repeat(size)}`,
  }));
}

export async function tailTokens(repository: CoachTimelineRepository): Promise<number> {
  const state = await repository.readContextState();
  if (state === undefined) return 0;
  const [newest] = await repository.readNewestEpisodes(1);
  const afterSeq = Math.max(state.originSeq - 1, newest?.lastSeq ?? 0);
  const entries = await repository.readModelEntries(afterSeq);
  return entries.reduce((sum, entry) => sum + entry.modelTokens, 0);
}

export async function episodes(
  repository: CoachTimelineRepository,
): Promise<CoachContextEpisode[]> {
  return (await repository.readNewestEpisodes(1_000)).reverse();
}

export function estimateTokens(text: string): number {
  return Math.ceil((text.length / 4) * 1.2);
}

export function messageText(content: unknown): string {
  return typeof content === "string" ? content : JSON.stringify(content);
}
