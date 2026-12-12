import type { CoachLanguage } from "@enduragent/i18n";
import { engineConfigFromConfig, openModelCatalog, type ConfirmationGate } from "@enduragent/core";
import type {
  CoachEngine,
  CoachOperations,
  PlanChangeRpcOperations,
  PlanCreationOperations,
  PlanningReadOperations,
  PlanningRequestOperations,
} from "@enduragent/coach-contract";
import { join } from "node:path";
import { prepareAthleteHome, type AthleteHome } from "@enduragent/kernel-node/home";
import type { WriterProtocolListener } from "@enduragent/kernel-node/lock";
import { createLocalCoachComposition, type LocalCoachComposition } from "./composition.js";
import type { SpendMeterService } from "./spend-meter.js";
import { checkHomeReadiness, type ReadinessFailure } from "./readiness.js";
import { withCoachStoreWriter } from "./runtime.js";
import { startCoachTracing } from "./tracing.js";
import { sameHome } from "./same-home.js";

export interface LocalCoachLifecycle {
  readonly language: CoachLanguage;
  readonly home: AthleteHome;
  readonly engine: CoachEngine;
  readonly operations: CoachOperations &
    PlanningReadOperations &
    PlanningRequestOperations &
    PlanCreationOperations &
    PlanChangeRpcOperations;
  readonly spendMeter: SpendMeterService;
  readonly desktopChat?: LocalCoachComposition["desktopChat"];
  readonly confirmations: Pick<ConfirmationGate, "peek" | "confirm" | "cancel" | "clear">;
  readonly listener: WriterProtocolListener;
  startInitialRefresh(): Promise<void>;
  close(): Promise<void>;
}

export type LocalCoachRunResult<T> =
  | { readonly status: "completed"; readonly value: T }
  | ReadinessFailure;

export interface WithLocalCoachInput<T> {
  readonly env: Record<string, string | undefined>;
  readonly home: AthleteHome;
  readonly preferredLanguages?: readonly string[];
  readonly deferInitialRefresh?: boolean;
  readonly operation: (lifecycle: LocalCoachLifecycle) => Promise<T>;
}

type WriterValue<T> =
  | { readonly kind: "readiness-failure"; readonly result: ReadinessFailure }
  | { readonly kind: "fulfilled"; readonly value: T }
  | { readonly kind: "rejected"; readonly error: unknown };

export async function withLocalCoach<T>(
  input: WithLocalCoachInput<T>,
): Promise<LocalCoachRunResult<T>> {
  if (typeof input.operation !== "function") {
    throw new TypeError("invalid local coach operation");
  }
  const selectedHome = await prepareAthleteHome(input.home);
  const writerEnv = { ...input.env, ENDURAGENT_HOME: selectedHome.root };
  const modelCatalog = openModelCatalog({
    installationRoot: selectedHome.root,
    cacheDirectory: join(selectedHome.configDir, "model-catalog", "daemon-cache"),
  });
  let operationOutcome: Extract<WriterValue<T>, { kind: "rejected" }> | undefined;
  let writerValue: WriterValue<T> | undefined;
  let runnerFailure: { readonly error: unknown } | undefined;
  const tracing = await startCoachTracing(input.env);
  try {
    await modelCatalog.start();
    writerValue = await withCoachStoreWriter(writerEnv, {
      beforeStoreOpen: async (resolvedHome) => {
        if (!sameHome(resolvedHome, selectedHome)) {
          throw new TypeError("Writer home does not match the selected athlete home.");
        }
      },
      operation: async (context): Promise<WriterValue<T>> => {
        const readiness = await checkHomeReadiness(context.home, {
          projectConfig: (config) =>
            engineConfigFromConfig(config, { catalog: modelCatalog.current() }),
        });
        if (readiness.status !== "ready") {
          return {
            kind: "readiness-failure",
            result: readiness,
          };
        }
        const compositionConfig =
          readiness.config.dataDir === selectedHome.root
            ? readiness.config
            : { ...readiness.config, dataDir: selectedHome.root };
        const catalog = modelCatalog.current();
        let lifecycle: LocalCoachComposition | undefined;
        let lifecycleCloseOutcome: { kind: "succeeded" } | { kind: "failed"; error: unknown } = {
          kind: "succeeded",
        };
        let outcome: WriterValue<T> | undefined;
        try {
          lifecycle = await createLocalCoachComposition({
            env: writerEnv,
            ...(input.preferredLanguages === undefined
              ? {}
              : { preferredLanguages: input.preferredLanguages }),
            home: selectedHome,
            context,
            config: compositionConfig,
            catalog,
            readCatalog: () => modelCatalog.current(),
            ...(input.deferInitialRefresh === undefined
              ? {}
              : { deferInitialRefresh: input.deferInitialRefresh }),
          });
          const publishedLifecycle = lifecycle;
          try {
            outcome = {
              kind: "fulfilled",
              value: await input.operation({
                home: selectedHome,
                language: publishedLifecycle.language,
                engine: publishedLifecycle.engine,
                operations: publishedLifecycle.operations,
                spendMeter: publishedLifecycle.spendMeter,
                desktopChat: publishedLifecycle.desktopChat,
                confirmations: publishedLifecycle.confirmations,
                listener: context.listener,
                startInitialRefresh: () => publishedLifecycle.startInitialRefresh(),
                close: () => publishedLifecycle.close(),
              }),
            };
          } catch (error) {
            operationOutcome = { kind: "rejected", error };
            outcome = operationOutcome;
          }
        } finally {
          if (lifecycle !== undefined) {
            try {
              await lifecycle.close();
            } catch (error) {
              lifecycleCloseOutcome = { kind: "failed", error };
            }
          }
        }
        if (lifecycleCloseOutcome.kind === "failed" && operationOutcome === undefined) {
          throw lifecycleCloseOutcome.error;
        }
        if (outcome === undefined) throw new TypeError("local coach operation produced no result");
        return outcome;
      },
    });
  } catch (error) {
    runnerFailure = { error: operationOutcome?.error ?? error };
  } finally {
    try {
      await modelCatalog.shutdown();
    } catch (error) {
      runnerFailure ??= { error: operationOutcome?.error ?? error };
    }
    await tracing.shutdown();
  }
  if (runnerFailure !== undefined) throw runnerFailure.error;
  if (writerValue === undefined) throw new TypeError("local coach produced no result");
  if (writerValue.kind === "rejected") throw writerValue.error;
  if (writerValue.kind === "readiness-failure") return writerValue.result;
  return { status: "completed", value: writerValue.value };
}
