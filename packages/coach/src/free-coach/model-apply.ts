import {
  FREE_COACH_PROVIDER,
  type ConfigureRuntimeRpcParams,
  type ConfigureRuntimeRpcResult,
  type FreeCoachView,
} from "@enduragent/coach-contract";

export const FIRST_APPLY_RETRY_MS = 100;
export const LONGEST_APPLY_RETRY_MS = 2_000;

export interface ModelApplyInput {
  readonly configure: (request: ConfigureRuntimeRpcParams) => Promise<ConfigureRuntimeRpcResult>;
  readonly stillFreeCoach: () => boolean;
  readonly wait: (ms: number) => Promise<void>;
  readonly update: (state: FreeCoachView["modelUpdate"]) => void;
  readonly failed: (error: unknown) => void;
}

export interface ModelApply {
  apply(model: string): void;
  settled(): Promise<void>;
  close(): void;
}

export function createModelApply(input: ModelApplyInput): ModelApply {
  let generation = 0;
  let closed = false;
  let running: Promise<void> = Promise.resolve();

  const attempt = async (model: string): Promise<ConfigureRuntimeRpcResult | null> => {
    try {
      return await input.configure({ llm: { provider: FREE_COACH_PROVIDER, model } });
    } catch (error) {
      input.failed(error);
      return null;
    }
  };

  const run = async (mine: number, model: string) => {
    const current = () => !closed && mine === generation;
    let delay = FIRST_APPLY_RETRY_MS;
    while (current() && input.stillFreeCoach()) {
      const result = await attempt(model);
      if (!current()) return;
      if (result?.status === "applied") return input.update(null);
      if (result?.status !== "refused" || result.reason !== "busy-replying") {
        return input.update("failed");
      }
      await input.wait(delay);
      delay = Math.min(delay * 2, LONGEST_APPLY_RETRY_MS);
    }
    if (current()) input.update(null);
  };

  return {
    apply(model) {
      generation += 1;
      input.update("applying");
      running = run(generation, model);
    },
    settled: () => running,
    close() {
      closed = true;
    },
  };
}
