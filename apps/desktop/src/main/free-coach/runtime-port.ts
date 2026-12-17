import type {
  ConfigureRuntimeRpcParams,
  LlmProvider,
  RuntimeConfigSnapshot,
} from "@enduragent/coach-contract";
import { readSelectedLlmProvider } from "../credential-runtime.js";
import type { CredentialSlotStatus } from "../credential-vault.js";

export interface FreeCoachRuntimePort {
  applyExplicit(request: ConfigureRuntimeRpcParams): Promise<void>;
  applyExistingLlmSelection(
    provider: LlmProvider,
    request: ConfigureRuntimeRpcParams,
  ): Promise<boolean>;
  getRuntimeConfig(): Promise<RuntimeConfigSnapshot>;
  chatGptProfilePresent(): Promise<boolean>;
}

export interface FreeCoachSelection {
  readonly provider: LlmProvider | undefined;
  readonly model: string;
}

export async function readFreeCoachSelection(
  runtime: FreeCoachRuntimePort | undefined,
  readStoredSlots: () => Promise<readonly CredentialSlotStatus[]>,
): Promise<FreeCoachSelection> {
  if (runtime === undefined) throw new TypeError("runtime not ready");
  const snapshot = await runtime.getRuntimeConfig();
  const storedCredentialSlots = (await readStoredSlots())
    .filter((status) => status.state === "configured")
    .map((status) => status.slot);
  const provider = readSelectedLlmProvider(snapshot, {
    chatGptProfilePresent: await runtime.chatGptProfilePresent(),
    storedCredentialSlots,
  });
  return { provider, model: snapshot.llm.model };
}
