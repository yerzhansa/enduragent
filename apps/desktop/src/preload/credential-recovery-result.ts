import { UnusableKeyFolderSchema } from "@enduragent/coach-contract";
import { exactKeys, record } from "./shape.js";

export function parseCredentialRecoveryStatus(value: unknown): unknown {
  if (!record(value) || typeof value.state !== "string") throw new TypeError();
  if (
    value.state === "ready" &&
    exactKeys(value, ["state", "unverifiedEnvelopes"]) &&
    typeof value.unverifiedEnvelopes === "number" &&
    Number.isSafeInteger(value.unverifiedEnvelopes) &&
    value.unverifiedEnvelopes >= 0
  ) {
    return { state: "ready", unverifiedEnvelopes: value.unverifiedEnvelopes };
  }
  if (
    (value.state === "locked" || value.state === "missing" || value.state === "unavailable") &&
    exactKeys(value, ["state"])
  ) {
    return { state: value.state };
  }
  if (value.state === "unavailable" && exactKeys(value, ["folder", "state"])) {
    const folder = UnusableKeyFolderSchema.safeParse(value.folder);
    if (folder.success) return { state: "unavailable", folder: folder.data };
  }
  throw new TypeError();
}

const RESET_REASONS: ReadonlySet<unknown> = new Set([
  "runtime-unavailable",
  "storage-failed",
  ...UnusableKeyFolderSchema.options,
]);

export function parseCredentialResetResult(value: unknown): unknown {
  if (!record(value) || typeof value.status !== "string") throw new TypeError();
  if (
    value.status === "reset" &&
    exactKeys(value, ["status", "keyCleanupPending"]) &&
    typeof value.keyCleanupPending === "boolean"
  ) {
    return { status: "reset", keyCleanupPending: value.keyCleanupPending };
  }
  if (
    value.status === "refused" &&
    exactKeys(value, ["status", "reason"]) &&
    RESET_REASONS.has(value.reason)
  ) {
    return { status: "refused", reason: value.reason };
  }
  throw new TypeError();
}
