import type { PlanChangeEventSource, PlanCreationOperations } from "@enduragent/coach-contract";
import type { IntentTranslationPort } from "@enduragent/engine";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { readLegacyCurrentPlanSummary } from "@enduragent/kernel-node/planning";
import type { AthleteHome, AuthoredIdentity } from "@enduragent/kernel-node/home";
import { createGoalEventCandidateSource } from "./goal-event-candidate-source.js";
import { createPlanCreationOperations, type PlanCreationHost } from "./plan-creation-operations.js";

type AfterOperation = <Args extends unknown[], Result>(
  operation: (...args: Args) => Promise<Result>,
) => (...args: Args) => Promise<Result>;

const FIRST_DAY_OF_WEEK_ENV = "ENDURAGENT_FIRST_DAY_OF_WEEK";

export function firstDayOfWeekFrom(env: Readonly<Record<string, string | undefined>>): number {
  const day = Number(env[FIRST_DAY_OF_WEEK_ENV]);
  return Number.isInteger(day) && day >= 1 && day <= 7 ? day : 1;
}

export function composePlanCreation(input: {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly lightPlanList: boolean;
  readonly home: AthleteHome;
  readonly identity: AuthoredIdentity;
  readonly eventSources: { read(): Promise<PlanChangeEventSource[]> };
  readonly translator: () => IntentTranslationPort;
  readonly athleteId: () => string | null;
  readonly calendarConnected: () => boolean;
  readonly intervalsConfigured: () => boolean;
  readonly warnLegacyPlanSkipped: () => void;
  readonly today: () => string;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly firstDay: number;
}): PlanCreationHost {
  return createPlanCreationOperations({
    translator: {
      translateIntent: (text, schema, context) =>
        input.translator().translateIntent(text, schema, context),
    },
    store: input.store,
    lightPlanList: input.lightPlanList,
    repository: createPlanCreationRepository(input.store),
    identity: input.identity,
    crypto: globalThis.crypto,
    eventCandidates: createGoalEventCandidateSource({
      eventSources: input.eventSources,
      today: input.today,
    }),
    eventSources: input.eventSources,
    calendarConnected: input.calendarConnected,
    ftp: { athleteId: input.athleteId },
    intervalsConfigured: input.intervalsConfigured,
    legacyPlan: () =>
      readLegacyCurrentPlanSummary({
        home: input.home,
        logger: { warn: input.warnLegacyPlanSkipped },
      }),
    today: input.today,
    timezone: input.timezone,
    now: input.now,
    firstDay: () => input.firstDay,
  });
}

export function planCreationRpc(
  operations: PlanCreationHost,
  afterActivate: AfterOperation,
): Omit<PlanCreationOperations, "plan.close"> {
  return {
    "plan_creation.start": operations["plan_creation.start"],
    "plan_creation.set": operations["plan_creation.set"],
    "plan_creation.quick_change": operations["plan_creation.quick_change"],
    "plan_creation.read_limits": operations["plan_creation.read_limits"],
    "plan_creation.preview": operations["plan_creation.preview"],
    "plan_creation.discard": operations["plan_creation.discard"],
    "plan_creation.activate": afterActivate(operations["plan_creation.activate"]),
  };
}
