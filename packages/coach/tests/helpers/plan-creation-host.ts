import { onTestFinished } from "vitest";
import type { IntentTranslationPort } from "@enduragent/engine";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import type { PlanCreationRacePriority } from "@enduragent/coach-contract";
import type { FtpFacts } from "../../src/plan-creation-ftp.js";
import { createPlanCreationOperations } from "../../src/plan-creation-operations.js";
import { usualWeekWindow, type UsualWeek } from "../../src/usual-week.js";

export interface PlanCreationHostOptions {
  readonly today?: string;
  readonly firstDay?: number;
  readonly facts?: FtpFacts;
  readonly candidates?: readonly {
    name: string;
    date: string;
    priority: PlanCreationRacePriority | null;
  }[];
  readonly usualWeek?: (firstDay: number, today: string) => UsualWeek;
  readonly translator?: IntentTranslationPort;
  readonly seed?: (store: ReturnType<typeof openSqliteStorage>) => Promise<unknown>;
}

export async function planCreationHost(options: PlanCreationHostOptions = {}) {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  await options.seed?.(store);
  const state = {
    today: options.today ?? "1998-09-02",
    firstDay: options.firstDay ?? 1,
    facts: options.facts ?? ({ kind: "no-ftp", estimateWatts: null } as FtpFacts),
  };
  let sequence = 0;
  const nextId = () => `cmd-${++sequence}`;
  const identity = {
    deviceId: async () => "plan-creation-host-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({
      physicalMs: Date.parse(`${state.today}T09:00:00.000Z`),
      counter: ++sequence,
    }),
  };
  const usualWeek = options.usualWeek;
  const operations = createPlanCreationOperations({
    store,
    repository: createPlanCreationRepository(store),
    identity,
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => options.candidates ?? [] },
    eventSources: { read: async () => [] },
    ftpFacts: { read: async () => state.facts },
    usualWeek: {
      read: async (firstDay) =>
        usualWeek === undefined
          ? { window: usualWeekWindow(state.today, firstDay), prefill: null, history: null }
          : usualWeek(firstDay, state.today),
    },
    firstDay: () => state.firstDay,
    ...(options.translator === undefined ? {} : { translator: options.translator }),
    today: () => state.today,
    now: () => Date.parse(`${state.today}T09:00:00.000Z`),
  });
  const count = async (table: string): Promise<number> =>
    Number((await store.get(`SELECT count(*) AS n FROM ${table}`))?.n);
  const rows = async () => ({
    answers: await count("plan_creation_answer"),
    commands: await count("planning_command"),
    revisions: await count("plan_creation_draft_revision"),
    plans: await count("plan"),
  });
  return { store, state, operations, nextId, rows };
}
