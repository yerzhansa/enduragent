import {
  bootstrapReference,
  type AthleteDataReader,
  type Config,
  type ReferenceRuntime,
  type Sport,
} from "@enduragent/core";
import { resolveAthleteHome, type AthleteHome } from "@enduragent/kernel-node/home";
import {
  createStoreRuntime,
  type StoreRuntime,
  type StoreRuntimeDependencies,
} from "./store-runtime.js";

export interface PreparedCoachComposition {
  readonly athleteData?: AthleteDataReader;
  readonly reference?: ReferenceRuntime;
  readonly close?: () => Promise<void>;
}

export interface LocalBotDependencies {
  readonly env?: Record<string, string | undefined>;
  readonly resolveHome?: (env: Record<string, string | undefined>) => AthleteHome;
  readonly bootstrap?: typeof bootstrapReference;
  readonly createRuntime?: (input: ConstructorParameters<typeof StoreRuntime>[0]) => StoreRuntime;
  readonly runtimeDependencies?: StoreRuntimeDependencies;
}

export async function prepareStoreCoachComposition(
  input: { config: Config; sport: Sport },
  dependencies: LocalBotDependencies = {},
): Promise<PreparedCoachComposition> {
  if (input.config.dataSource === "platform") return {};
  const env = dependencies.env ?? process.env;
  const home = (dependencies.resolveHome ?? resolveAthleteHome)(env);
  let runtime: StoreRuntime | undefined;
  const reference = await (dependencies.bootstrap ?? bootstrapReference)({
    dataDir: input.config.dataDir,
    intervals: input.config.intervals,
    readCalendarTimeZone: () => input.config.session.timezone,
    sport: input.sport,
    startScheduler: false,
    attemptLedgerForRun: () => {
      if (runtime === undefined)
        throw new Error("Store runtime has not started its paired window.");
      return runtime.attemptLedgerForRun();
    },
  });
  const storeRuntime = (dependencies.createRuntime ?? ((options) => createStoreRuntime(options)))({
    env,
    config: input.config,
    home,
    reference,
    dependencies: dependencies.runtimeDependencies,
  });
  runtime = storeRuntime;
  await storeRuntime.runWindow();
  storeRuntime.startScheduler();
  return Object.freeze({
    athleteData: storeRuntime.athleteData,
    reference,
    close: () => storeRuntime.close(),
  });
}
