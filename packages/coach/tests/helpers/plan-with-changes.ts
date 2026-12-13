import type {
  PlanChangeEventSource,
  PlanChangeIntent,
  PlanChangeModel,
} from "@enduragent/coach-contract";
import type { IntentTranslationPort } from "@enduragent/engine";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations, type MigratorStore, type SqlStore } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { createPlanChangeOperations } from "../../src/plan-change-operations.js";
import { createPlanCreationOperations } from "../../src/plan-creation-operations.js";
import { changeOfEveryWorkout } from "./desktop-chat-ports.js";
import { activatePlanCreation, FITNESS_GOAL } from "./plan-creation-v2.js";

type Store = SqlStore & MigratorStore;

export async function planWithChanges(
  options: {
    readonly store?: Store;
    readonly translator?: IntentTranslationPort;
    readonly lightPlanList?: boolean;
    readonly races?: PlanChangeEventSource[];
  } = {},
) {
  const store = options.store ?? openSqliteStorage(":memory:");
  if (options.store === undefined) await runMigrations(store, MIGRATIONS);
  const clock = { ms: Date.parse("1998-09-02T08:00:00.000Z") };
  let sequence = 100;
  const identity = {
    deviceId: async () => "plan-with-changes-test",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: clock.ms, counter: ++sequence }),
  };
  const dependencies = {
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => 19980902,
    now: () => clock.ms,
  };
  const eventSources = { read: async () => options.races ?? [] };
  const creationInput = {
    ...dependencies,
    repository: createPlanCreationRepository(store),
    calendarConnected: () => false,
    eventCandidates: { read: async () => [] },
    eventSources,
    today: () => "1998-09-02",
  };
  const creation = createPlanCreationOperations({
    ...creationInput,
    lightPlanList: options.lightPlanList ?? false,
  });
  const changeInput = {
    ...dependencies,
    calendarConnected: async () => false,
    ftp: createCyclingPlanFtpAdapter({
      readManual: async () => null,
      readIntervalsFtp: async () => null,
      readIntervalsEftp: async () => null,
      saveManual: async () => {},
      refreshIntervals: async () => {},
    }),
    logger: { warn: () => {} },
    eventSources,
  };
  const changes = createPlanChangeOperations({
    ...changeInput,
    ...(options.translator === undefined ? {} : { translator: options.translator }),
  });
  const { planId, draft } = await activatePlanCreation(
    creation,
    {
      goal: FITNESS_GOAL,
      week: {
        mode: "fixed",
        usableWeekdays: [2, 4, 6],
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        baseline: "regular",
        source: { kind: "athlete" },
      },
      limits: { rules: [] },
      overrides: { start: "1998-09-02" },
    },
    () => `creation-${++sequence}`,
  );
  const version = async () =>
    Number((await store.get("SELECT version FROM planning_plan WHERE status='active'"))?.version);
  const seedCanceled = async (content: Partial<PlanChangeModel>): Promise<string> => {
    const id = identity.newUlid();
    const change = { ...changeOfEveryWorkout(id, "cancelled"), ...content, planId };
    const { title, intent, diff, totals, supersedes, premises, confidence } = change;
    const row = [clock.ms, clock.ms, clock.ms, "plan-with-changes-test", clock.ms, 0] as const;
    await store.run(
      `INSERT INTO plan_change (id,plan_id,status,version,base_revision_number,result_revision_number,diff_json,rationale,
      premises_json,preview_fingerprint,reconciliation_effect_json,created_at_ms,updated_at_ms,terminal_at_ms,device_id,
      hlc_physical_ms,hlc_counter) VALUES (?,?,'discarded',2,1,NULL,?,?,?,?,'{}',?,?,?,?,?,?)`,
      [
        id,
        planId,
        JSON.stringify({ title, intent, diff, totals, supersedes, premises, confidence }),
        title,
        JSON.stringify(premises),
        "a".repeat(64),
        ...row,
      ],
    );
    const { undo: _undo, ...stored } = change;
    for (const [name, result] of [
      [
        "plan_change.preview",
        { status: "previewed", change: { ...stored, status: "pending" }, version: 1 },
      ],
      ["plan_change.apply", { status: "cancelled", changeId: id, version: 1 }],
    ] as const) {
      await store.run(
        `INSERT INTO planning_command (command_name,command_id,request_digest,status,aggregate_refs_json,result_json,
        error_code,error_json,version,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
        VALUES (?,?,?,'succeeded',?,?,NULL,NULL,2,?,?,?,?,?)`,
        [
          name,
          `seeded-${id}`,
          "a".repeat(64),
          JSON.stringify({ planId, planChangeId: id }),
          JSON.stringify(result),
          ...row.slice(1),
        ],
      );
    }
    return id;
  };
  return {
    store,
    clock,
    creation,
    changeInput,
    changes,
    planId,
    draft,
    version,
    fullList: () => createPlanCreationOperations(creationInput)["plan.list"]({}),
    async preview(intent: PlanChangeIntent = { kind: "longest-workout", minutes: 60 }) {
      const result = await changes["plan_change.preview"]({
        commandId: `preview-${++sequence}`,
        planId,
        expectedVersion: await version(),
        intent,
      });
      if (result.status !== "previewed") throw new Error(`No preview: ${JSON.stringify(result)}`);
      return result.change;
    },
    async decide(changeId: string, decision: "apply" | "cancel") {
      const result = await changes["plan_change.apply"]({
        commandId: `apply-${++sequence}`,
        planId,
        changeId,
        expectedVersion: await version(),
        decision,
      });
      if (result.status === "rejected") throw new Error(`Not decided: ${result.reason}`);
      return result;
    },
    seedCanceled,
    async seedLargeCanceled(count: number): Promise<string[]> {
      const ids: string[] = [];
      for (let n = 0; n < count; n += 1) ids.push(await seedCanceled({}));
      return ids;
    },
    close: () => store.close(),
  };
}
