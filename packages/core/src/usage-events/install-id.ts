import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFileSync } from "../io/atomic-write-file-sync.js";

export const USAGE_INSTALL_ID_FILE = "usage-install-id";

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

type StoredInstallId =
  | { readonly kind: "valid"; readonly value: string }
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" };

function readStored(path: string): StoredInstallId {
  let contents: string;
  try {
    contents = readFileSync(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { kind: "missing" }
      : { kind: "invalid" };
  }
  const value = contents.trim();
  return UUID_V4_PATTERN.test(value) ? { kind: "valid", value } : { kind: "invalid" };
}

export function hashUsageInstallId(rawId: string): string {
  return createHash("sha256").update(rawId, "utf8").digest("hex");
}

function createStored(
  directory: string,
  path: string,
  replace: boolean,
  createId: () => string,
): StoredInstallId {
  const value = createId();
  if (!UUID_V4_PATTERN.test(value)) return { kind: "invalid" };
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (replace) atomicWriteFileSync(path, `${value}\n`);
    else writeFileSync(path, `${value}\n`, { flag: "wx", mode: 0o600 });
    return { kind: "valid", value };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EEXIST"
      ? readStored(path)
      : { kind: "invalid" };
  }
}

export function readOrCreateUsageInstallId(
  directory: string,
  options: { readonly createId?: () => string } = {},
): string | undefined {
  const path = join(directory, USAGE_INSTALL_ID_FILE);
  const createId = options.createId ?? randomUUID;
  const existing = readStored(path);
  const stored =
    existing.kind === "valid"
      ? existing
      : createStored(directory, path, existing.kind === "invalid", createId);
  return stored.kind === "valid" ? hashUsageInstallId(stored.value) : undefined;
}
