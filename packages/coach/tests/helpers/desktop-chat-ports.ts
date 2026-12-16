import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ChatAttachmentComposerReadModel,
  type ChatAttachmentReference,
  type ChatWatchEvent,
  type ListPlansResult,
  type PlanChangeModel,
  type PlanChangeWorkout,
  type RunningReply,
  type SpendSummary,
  type StoppedReply,
  type WorkoutCardView,
} from "@enduragent/coach-contract";
import { createConversationStore, type ChatQueueRecord } from "@enduragent/core";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCoachCards } from "../../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../../src/coach-timeline/sqlite-conversation-store.js";
import type { ChatReplies, ChatWorkouts, DesktopChatPorts } from "../../src/desktop-chat/ports.js";
import { createInvocationCoordinator } from "../../src/daemon/invocation-coordinator.js";
import { createChatStateReader } from "../../src/desktop-chat/state.js";
import { createChatSignals } from "../../src/desktop-chat/wire.js";
import { decidedPlanChange } from "../../src/plan-change-read.js";
import type { RuntimeBundle } from "../../src/runtime-bundle.js";

export const NO_PLAN: ListPlansResult = {
  calendarConnected: false,
  legacy: null,
  creation: null,
  active: null,
  closed: [],
  changes: [],
  decided: [],
  changesPaused: null,
};

const COMPOSER: ChatAttachmentComposerReadModel = {
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "anthropic", model: "test-model", transport: "ai-sdk" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "unknown_model",
      source: "unknown",
      checkedAt: "1998-03-03T00:00:00.000Z",
    },
  },
  draft: null,
};

export const NO_QUEUE: ChatQueueRecord = { schemaVersion: 3, revision: 0, items: [] };

const SPEND = {
  localDate: "1998-03-03",
  timezone: "UTC",
  dailyCapUsd: 2,
  knownSpendUsd: 0,
  capStatus: "below",
  capMode: "warn",
} as SpendSummary;

export const seqsOf = (events: readonly ChatWatchEvent[]) =>
  events.map((event) => (event.kind === "failed" ? null : event.seq));

const ULID_DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function changeIdAt(time: string, last = "0"): string {
  let left = Date.parse(time);
  let id = "";
  for (let digit = 0; digit < 10; digit += 1) {
    id = `${ULID_DIGITS[left % 32]}${id}`;
    left = Math.floor(left / 32);
  }
  return `${id}${"0".repeat(15)}${last}`;
}

export function planChange(
  changeId: string,
  status: ListPlansResult["changes"][number]["status"] = "pending",
): ListPlansResult["changes"][number] {
  const totals = { plan: 120, weeks: [{ number: 1, minutes: 120 }] };
  return {
    changeId,
    planId: "01J00000000000000000000001",
    baseRevisionNumber: 1,
    status,
    title: "A shorter long ride",
    intent: { kind: "longest-workout", minutes: 120 },
    diff: [],
    totals: { before: totals, after: totals },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: null,
    undo: null,
    confidence: "high",
    premises: [],
  };
}

const interval = (seconds: number, percent: number) =>
  ({
    part: percent > 70 ? "interval" : "recovery",
    seconds,
    target: { kind: "steady", percent },
  }) as const;

export function changeOfEveryWorkout(
  changeId: string,
  status: PlanChangeModel["status"] = "applied",
): PlanChangeModel {
  const workout = (n: number, easier: boolean) => ({
    id: `workout-${n}`,
    name: `Sweet spot ${n}`,
    kind: "hard" as const,
    date: new Date(Date.parse("1998-03-02T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10),
    minutes: easier ? 45 : 60,
    pinned: false,
    guidance: "Keep a steady cadence and stay seated. ".repeat(3).trim(),
    power: 220,
    content: {
      version: 1 as const,
      zone: "sweet-spot" as const,
      load: 70,
      why: "sustained-power" as const,
      blocks: Array.from({ length: easier ? 3 : 4 }, () => ({
        kind: "repeat" as const,
        times: 3,
        steps: [interval(200, 90), interval(100, 50)] as [
          ReturnType<typeof interval>,
          ReturnType<typeof interval>,
        ],
      })),
    },
  });
  const totals = (minutes: number) => ({
    plan: minutes * 24,
    weeks: Array.from({ length: 24 }, (_, n) => ({ number: n + 1, minutes })),
  });
  return {
    ...planChange(changeId, status),
    undo: status === "applied" ? { eligible: false, reason: "not-newest" } : null,
    diff: Array.from({ length: 72 }, (_, n) => ({
      workoutId: `workout-${n}`,
      before: workout(n, false),
      after: workout(n, true),
    })),
    totals: { before: totals(180), after: totals(135) },
  };
}

function short(workout: PlanChangeWorkout | null) {
  if (workout === null) return null;
  const { name, kind, date, minutes, supportingEventId } = workout;
  return {
    name,
    kind,
    date,
    minutes,
    ...(supportingEventId === undefined ? {} : { supportingEventId }),
  };
}

export function withShortDecided({ changes, ...list }: ListPlansResult): ListPlansResult {
  const waiting = changes.filter(({ status }) => status === "pending");
  const decided = changes.flatMap((change) =>
    change.status === "pending"
      ? []
      : [
          decidedPlanChange({
            ...change,
            status: change.status,
            createdAtMs: 0,
            changedWorkouts: change.diff.length,
            diff: change.diff.map(({ workoutId, before, after }) => ({
              workoutId,
              before: short(before),
              after: short(after),
            })),
          }),
        ],
  );
  return { ...list, changes: waiting, decided };
}

export async function desktopChatPorts(path = ":memory:", dataDir?: string) {
  const store = openSqliteStorage(path);
  await runMigrations(store, MIGRATIONS);
  const timeline = createCoachTimelineRepository(store);
  const signals = createChatSignals();
  const now = {
    ms: Date.parse("1998-03-03T10:00:00.000Z"),
    plan: NO_PLAN,
    queue: NO_QUEUE,
    composer: COMPOSER,
    attachments: {} as Record<string, ChatAttachmentReference[]>,
    spend: SPEND,
    ai: { provider: "anthropic", access: "access-1" } as {
      readonly provider: "anthropic";
      readonly access: string;
    } | null,
    freeCoach: null as { readonly model: string; readonly key: string } | null,
    reply: null as RunningReply | null,
    stopReason: "app-closed" as StoppedReply["reason"],
    workout: null as WorkoutCardView | null,
  };
  const compaction = new ConversationCompactionScheduler({
    localDay: () => "1998-03-03",
    onError: () => undefined,
  });
  const options = {
    repository: timeline,
    compaction,
    timezone: () => "UTC",
    now: () => now.ms,
    changed: signals.changed,
  };
  const conversation = await SqliteConversationStore.open(options);
  const unused = () => {
    throw new Error("This test does not use this port.");
  };
  const chatStore =
    dataDir === undefined
      ? {
          readChatQueue: () => now.queue,
          updateChatQueue: (
            _chatId: string,
            change: (record: ChatQueueRecord) => ChatQueueRecord,
          ) => {
            now.queue = change(now.queue);
          },
        }
      : createConversationStore(dataDir, 0, {
          terminalTurnIds: () => conversation.terminalTurnIdSet(),
        });
  const bundle = {
    chatStore,
    engine: {},
    spendMeter: { getSpendSummary: async () => now.spend },
  } as unknown as RuntimeBundle;
  const ports: DesktopChatPorts = {
    invocations: createInvocationCoordinator(),
    recorded: (target) => target,
    store,
    timeline,
    conversation,
    migration: async () => ({ schemaVersion: 1, status: "done" }),
    cards: createCoachCards({ ...options, conversation, store }),
    bundle: () => bundle,
    engine: bundle.engine,
    aiAccess: () => {
      const free = now.freeCoach;
      if (free === null) {
        const provider = now.ai?.provider ?? "anthropic";
        return {
          configured: () => now.ai !== null,
          identity: () => now.ai,
          selection: () => ({ provider, model: "test-model", baseUrl: null }),
          freeCoachKey: () => null,
        };
      }
      const keyed = free.key.length > 0;
      return {
        configured: () => keyed,
        identity: () => (keyed ? { provider: "enduragent-free", access: "free-access" } : null),
        selection: () => ({
          provider: "enduragent-free",
          model: free.model,
          baseUrl: "http://127.0.0.1:9/api/v1",
        }),
        freeCoachKey: () => (keyed ? free.key : null),
      };
    },
    intervals: unused,
    accountId: unused,
    plans: async () => withShortDecided(now.plan),
    planChangeInReply: {} as DesktopChatPorts["planChangeInReply"],
    composer: async () => now.composer,
    attachments: async (messageId) => now.attachments[messageId] ?? [],
    linkAttachments: async () => undefined,
    signals,
    timezone: () => "UTC",
    now: () => now.ms,
  };
  const replies: ChatReplies = {
    running: () => now.reply,
    stopReason: () => now.stopReason,
  };
  const workouts: ChatWorkouts = { view: async () => now.workout };
  const failures: unknown[] = [];
  const folder = dataDir ?? mkdtempSync(join(tmpdir(), "desktop-chat-"));
  return {
    now,
    dataDir: folder,
    store,
    ports,
    replies,
    workouts,
    failures,
    reader: () => createChatStateReader(ports, replies, workouts, (error) => failures.push(error)),
    cards: createCoachCards({ ...options, conversation, store }),
    async turn(
      turnId: string,
      completedAt: string,
      kind: "turn-completed" | "turn-interrupted" = "turn-completed",
      coachText = `Answer ${turnId}`,
    ): Promise<number> {
      await conversation.appendTurnRecord(kind, {
        chatId: "desktop",
        turnId,
        completedAt: new Date(completedAt).toISOString(),
        athleteText: `Ask ${turnId}`,
        coachText,
      });
      return (await conversation.lastEntriesOfTurns([turnId])).get(turnId)?.seq ?? 0;
    },
    async linkChange(changeId: string, commandId: string): Promise<void> {
      await store.run(
        `INSERT INTO planning_command (command_name,command_id,request_digest,status,aggregate_refs_json,
        result_json,error_code,error_json,version,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
        VALUES ('plan_change.preview',?,?,'succeeded',?,'{}',NULL,NULL,2,1,1,'test-device',1,0)`,
        [commandId, "a".repeat(64), JSON.stringify({ planId: "plan-1", planChangeId: changeId })],
      );
    },
    async close() {
      await store.close();
      if (dataDir === undefined) rmSync(folder, { recursive: true, force: true });
    },
  };
}

export type DesktopChatPortsHarness = Awaited<ReturnType<typeof desktopChatPorts>>;
