import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface AsarCreateModule {
  readonly createPackage: (source: string, destination: string) => Promise<unknown>;
}

function isAsarCreateModule(value: unknown): value is AsarCreateModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "createPackage" in value &&
    typeof value.createPackage === "function"
  );
}

export async function packAsar(source: string, destination: string): Promise<void> {
  const desktopRequire = createRequire(
    fileURLToPath(new URL("../apps/desktop/package.json", import.meta.url)),
  );
  const loaded: unknown = desktopRequire("@electron/asar");
  if (!isAsarCreateModule(loaded)) throw new Error("@electron/asar is unavailable");
  await loaded.createPackage(source, destination);
}

export async function writeWindowsUnpackedCatalog(
  directory: string,
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<string> {
  const source = join(directory, "asar-src");
  for (const [relative, contents] of Object.entries(files)) {
    const path = join(source, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  const unpacked = join(directory, "win-unpacked");
  mkdirSync(join(unpacked, "resources"), { recursive: true });
  await packAsar(source, join(unpacked, "resources/app.asar"));
  return unpacked;
}
