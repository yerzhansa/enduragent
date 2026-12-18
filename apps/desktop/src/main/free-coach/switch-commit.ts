import { FREE_COACH_PROVIDER, type FreeCoachMainEvent } from "@enduragent/coach-contract";
import type { CredentialSlotStatus, CredentialVault } from "../credential-vault.js";
import { readFreeCoachSelection, type FreeCoachRuntimePort } from "./runtime-port.js";
import {
  RUNTIME_RETRY_LIMIT_MS,
  deleteAttempt,
  retryRuntimeStep,
  type RuntimeRetryClock,
} from "./runtime-retry.js";

export interface FreeCoachSwitchCommitDependencies {
  readonly vault: Pick<CredentialVault, "deleteCredential">;
  readonly runtime: () => FreeCoachRuntimePort | undefined;
  readonly readStoredSlots: () => Promise<readonly CredentialSlotStatus[]>;
  readonly send: (event: FreeCoachMainEvent) => Promise<unknown>;
  readonly clock: RuntimeRetryClock;
}

export interface FreeCoachSwitchCommit {
  afterLlmApplied(provider: string): void;
  launchRule(): void;
  storeKey<Stored>(store: () => Promise<Stored>): Promise<Stored>;
  settled(): Promise<void>;
}

export function createFreeCoachSwitchCommit(
  dependencies: FreeCoachSwitchCommitDependencies,
): FreeCoachSwitchCommit {
  let queue: Promise<void> = Promise.resolve();
  let keysStored = 0;

  const removeSlot = async (): Promise<void> => {
    let stored: readonly CredentialSlotStatus[];
    try {
      stored = await dependencies.readStoredSlots();
    } catch {
      stored = [];
    }
    const slot = stored.find((status) => status.slot === FREE_COACH_PROVIDER);
    if (slot !== undefined && slot.state === "missing") return;
    await retryRuntimeStep(
      deleteAttempt(() => dependencies.vault.deleteCredential(FREE_COACH_PROVIDER)),
      { clock: dependencies.clock, limitMs: RUNTIME_RETRY_LIMIT_MS },
    );
  };

  const removeUnselectedSlot = async (): Promise<void> => {
    let selected: string | undefined;
    try {
      selected = (
        await readFreeCoachSelection(dependencies.runtime(), dependencies.readStoredSlots)
      ).provider;
    } catch {
      return;
    }
    if (selected === undefined || selected === FREE_COACH_PROVIDER) return;
    await removeSlot();
  };

  const enqueue = (removal: () => Promise<void>): void => {
    const keysStoredWhenQueued = keysStored;
    queue = queue.then(() =>
      keysStored === keysStoredWhenQueued ? removal() : removeUnselectedSlot(),
    );
  };

  return {
    afterLlmApplied(provider) {
      if (provider === FREE_COACH_PROVIDER) return;
      enqueue(removeSlot);
      void dependencies.send({ kind: "switch-committed" });
    },
    launchRule() {
      enqueue(removeUnselectedSlot);
    },
    storeKey(store) {
      const stored = queue.then(store);
      queue = Promise.allSettled([stored]).then(() => {
        keysStored += 1;
      });
      return stored;
    },
    settled: () => queue,
  };
}
