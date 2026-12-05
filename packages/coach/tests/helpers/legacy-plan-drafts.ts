import { onTestFinished } from "vitest";
import { PlanCreationDraftSchema, type PlanCreationDraft } from "@enduragent/coach-contract";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { z } from "zod";
import { createPlanChangeOperations } from "../../src/plan-change-operations.js";
import {
  loadV1Fixture,
  V1_ACTIVATED_FIXTURES,
  V1_FIXTURE_NOW,
} from "./plan-creation-v1-fixtures.js";

export const LEGACY_TODAY = 19980105;

export type LegacyPlanScenario = keyof typeof V1_ACTIVATED_FIXTURES;
export const LEGACY_PLAN_SCENARIOS = Object.keys(V1_ACTIVATED_FIXTURES) as LegacyPlanScenario[];

export interface LegacyPlan {
  readonly planId: string;
  readonly snapshot: unknown;
  readonly draft: PlanCreationDraft;
  readonly confirmedLimitsText: () => Promise<unknown>;
}

export async function loadLegacyPlan(scenario: LegacyPlanScenario): Promise<LegacyPlan> {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  const fixture = await loadV1Fixture(store, V1_ACTIVATED_FIXTURES[scenario]);
  const planId = z.string().parse(fixture.planId);
  let sequence = 900;
  const changes = createPlanChangeOperations({
    store,
    identity: {
      deviceId: async () => "legacy-plan-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: V1_FIXTURE_NOW, counter: ++sequence }),
    },
    crypto: globalThis.crypto,
    todayDateKey: () => LEGACY_TODAY,
    now: () => V1_FIXTURE_NOW,
    calendarConnected: async () => false,
    ftp: createCyclingPlanFtpAdapter({
      readManual: async () => null,
      readIntervalsFtp: async () => null,
      readIntervalsEftp: async () => null,
      saveManual: async () => {},
      refreshIntervals: async () => {},
    }),
    logger: { warn: () => {} },
    eventSources: { read: async () => [] },
  });
  const row = await store.get("SELECT snapshot_json FROM plan_revision WHERE plan_id=?", [planId]);
  const snapshot: unknown = JSON.parse(z.string().parse(row?.snapshot_json));
  return {
    planId,
    snapshot,
    draft: PlanCreationDraftSchema.parse(snapshot),
    async confirmedLimitsText() {
      const result = await changes["plan_change.preview"]({
        commandId: "limits-preview",
        planId,
        expectedVersion: 1,
        intent: { kind: "longest-workout", minutes: 30 },
      });
      if (result.status !== "previewed") throw new Error(`Expected a preview: ${result.status}`);
      return result.change.premises.find((premise) => premise.id === "confirmed-limits")?.value;
    },
  };
}
