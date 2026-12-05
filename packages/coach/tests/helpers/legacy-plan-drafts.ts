import { onTestFinished } from "vitest";
import {
  PlanCreationDraftSchema,
  type PlanCreationAnswerInput,
  type PlanCreationCardModel,
  type PlanCreationDraft,
} from "@enduragent/coach-contract";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { z } from "zod";
import {
  landIcuEstimate,
  landIcuRideSettings,
} from "../../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createPlanChangeOperations } from "../../src/plan-change-operations.js";
import { createPlanCreationOperations } from "../../src/plan-creation-operations.js";

export const LEGACY_TODAY = 19980105;
const NOW = Date.parse("1998-01-05T09:00:00.000Z");
const SETTINGS = { id: 77, ftp: null, indoorFtp: null, updated: "1998-01-01T08:00:00.000+00:00" };

const COMMITMENT_RULES: Readonly<Record<string, unknown>> = {
  "Thu unavailable": [{ kind: "weekday-unavailable", day: 4 }],
  "Off mid January": [{ kind: "time-off", start: "1998-01-12", end: "1998-01-14" }],
  "Short Wednesdays, no hard Saturdays": [
    { kind: "weekday-duration", day: 3, minutes: 30 },
    { kind: "hard-weekday", day: 6 },
  ],
};

export interface LegacyPlan {
  readonly planId: string;
  readonly snapshot: unknown;
  readonly draft: PlanCreationDraft;
  readonly confirmedLimitsText: () => Promise<unknown>;
}

export async function activateLegacyPlan(
  answers: readonly PlanCreationAnswerInput[],
): Promise<LegacyPlan> {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  await landIcuRideSettings(store, SETTINGS);
  await landIcuEstimate(store, 19980104, 276);
  let sequence = 100;
  const identity = {
    deviceId: async () => "legacy-plan-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: NOW, counter: ++sequence }),
  };
  const host = createPlanCreationOperations({
    store,
    repository: createPlanCreationRepository(store),
    identity,
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    calendarConnected: () => true,
    ftp: { athleteId: () => "i1998" },
    today: () => "1998-01-05",
    todayDateKey: () => LEGACY_TODAY,
    now: () => NOW,
    translator: {
      async translateIntent(text, schema) {
        return schema.parse({
          outcome: "understood",
          title: "Did I read this right?",
          body: "Confirm the answer.",
          value: COMMITMENT_RULES[text],
        });
      },
    },
  });
  const changes = createPlanChangeOperations({
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => LEGACY_TODAY,
    now: () => NOW,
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
  const started = await host["plan_creation.start"]({ commandId: "start" });
  if (started.status !== "started") throw new Error("Expected a creation");
  let card: PlanCreationCardModel = started.planCreation;
  for (const answer of answers) {
    const result = await host["plan_creation.answer"]({
      commandId: `answer-${++sequence}`,
      creationId: card.creationId,
      expectedVersion: card.version,
      answer,
    });
    if (result.status !== "answered") throw new Error(`Rejected ${answer.kind}`);
    card = result.planCreation;
    if (card.pendingCheck !== null) {
      const confirmed = await host["plan_creation.answer"]({
        commandId: `confirm-${++sequence}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer: { kind: "check-action", checkId: card.pendingCheck.checkId, action: "confirm" },
      });
      if (confirmed.status !== "answered") throw new Error("Rejected the confirmation");
      card = confirmed.planCreation;
    }
  }
  const preview = await host["plan_creation.preview"]({
    commandId: "preview",
    creationId: card.creationId,
    expectedVersion: card.version,
  });
  if (preview.status !== "previewed") throw new Error("Expected a Draft");
  const activated = await host["plan_creation.activate"]({
    commandId: "activate",
    incumbent: null,
    creationId: card.creationId,
    expectedVersion: preview.planCreation.version,
  });
  if (activated.planId === null) throw new Error("Expected an active Plan");
  const planId = activated.planId;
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

const goal: readonly PlanCreationAnswerInput[] = [
  { kind: "goal", goal: { kind: "fitness" } },
  { kind: "plan-length", weeks: 4 },
];
const success: PlanCreationAnswerInput = {
  kind: "success",
  success: { kind: "fitness-choice", choice: "climb-stronger" },
};

export const LEGACY_ANSWER_SETS: Readonly<Record<string, readonly PlanCreationAnswerInput[]>> = {
  "fixed week with an eFTP": [
    ...goal,
    { kind: "schedule-mode", mode: "fixed" },
    {
      kind: "availability",
      mode: "fixed",
      weeklyHoursLimit: 6,
      longestWorkoutHours: 2,
      usableWeekdays: [1, 3, 6],
    },
    { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
    { kind: "commitments", commitments: { kind: "none" } },
    { kind: "baseline", baseline: "regular" },
    success,
    { kind: "restriction", restriction: { kind: "none" } },
    { kind: "ftp", ftp: { kind: "eftp", watts: 276 } },
  ],
  "fixed week with a typed FTP and time off": [
    ...goal,
    { kind: "schedule-mode", mode: "fixed" },
    {
      kind: "availability",
      mode: "fixed",
      weeklyHoursLimit: 8,
      longestWorkoutHours: 3,
      usableWeekdays: [6, 2, 4],
    },
    { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
    { kind: "commitments", commitments: { kind: "interpreted", text: "Off mid January" } },
    { kind: "baseline", baseline: "occasional" },
    success,
    {
      kind: "restriction",
      restriction: { kind: "no-hard-training", endDate: "1998-01-20" },
    },
    { kind: "ftp", ftp: { kind: "typed", watts: 250 } },
  ],
  "flexible week with weekday rules and a duration cap": [
    ...goal,
    { kind: "schedule-mode", mode: "flexible" },
    { kind: "availability", mode: "flexible", weeklyHoursLimit: 8, longestWorkoutHours: 3 },
    { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
    {
      kind: "commitments",
      commitments: { kind: "interpreted", text: "Short Wednesdays, no hard Saturdays" },
    },
    { kind: "baseline", baseline: "regular" },
    success,
    {
      kind: "restriction",
      restriction: { kind: "max-duration", hours: 1.5, endDate: "1998-01-25" },
    },
    { kind: "ftp", ftp: { kind: "eftp", watts: 276 } },
  ],
  "flexible week with an unavailable Thursday and no training": [
    ...goal,
    { kind: "schedule-mode", mode: "flexible" },
    { kind: "availability", mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 2 },
    { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
    { kind: "commitments", commitments: { kind: "interpreted", text: "Thu unavailable" } },
    { kind: "baseline", baseline: "starting-again" },
    success,
    { kind: "restriction", restriction: { kind: "no-training", endDate: "1998-01-06" } },
  ],
};
