import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { FREE_COACH_PROVIDER } from "@enduragent/coach-contract";
import type { CredentialVault } from "../credential-vault.js";
import { durableAtomicReplace } from "../durable-atomic-replace.js";

export const FREE_COACH_ERASE_PENDING_FILE_NAME = "free-coach-erase-pending.json";
const FILE_MODE = 0o600;

export type FreeCoachEraseStep = "remove-key" | "tell-coach";

export interface FreeCoachErasePending {
  read(): Promise<FreeCoachEraseStep | null>;
  save(step: FreeCoachEraseStep): Promise<boolean>;
  forget(): Promise<boolean>;
}

function parseStep(text: string): FreeCoachEraseStep | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== "schemaVersion,step") return null;
  if (record.schemaVersion !== 1) return null;
  return record.step === "remove-key" || record.step === "tell-coach" ? record.step : null;
}

export function createFreeCoachErasePending(root: string): FreeCoachErasePending {
  const path = join(root, FREE_COACH_ERASE_PENDING_FILE_NAME);
  return {
    async read() {
      try {
        return parseStep(await readFile(path, "utf8"));
      } catch {
        return null;
      }
    },
    async save(step) {
      const outcome = await durableAtomicReplace({
        root,
        fileName: FREE_COACH_ERASE_PENDING_FILE_NAME,
        contents: `${JSON.stringify({ schemaVersion: 1, step })}\n`,
        mode: FILE_MODE,
      }).catch(() => ({ state: "not-committed" as const }));
      return outcome.state === "durably-committed";
    },
    forget: () =>
      rm(path, { force: true }).then(
        () => true,
        () => false,
      ),
  };
}

async function removeErasedAccountKey(
  pending: Pick<FreeCoachErasePending, "read">,
  vault: Pick<CredentialVault, "deleteCredential">,
): Promise<boolean> {
  if ((await pending.read()) !== "remove-key") return false;
  return vault.deleteCredential(FREE_COACH_PROVIDER).then(
    (removed) => removed.status === "deleted",
    () => false,
  );
}

export async function prepareFreeCoachStartup(
  pending: Pick<FreeCoachErasePending, "read">,
  vault: Pick<CredentialVault, "deleteCredential" | "reapplyConfigured">,
): Promise<void> {
  await removeErasedAccountKey(pending, vault);
  await vault.reapplyConfigured();
}
