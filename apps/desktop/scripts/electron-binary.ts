import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const STALE_LOCK_MS = 10 * 60_000;
const LOCK_WAIT_MS = 15 * 60_000;
const verifiedPaths = new Set<string>();

export interface ElectronInstallDependencies {
  readonly electronDirectory: string;
  readonly platform: NodeJS.Platform;
  readonly binaryProblem: (filePath: string) => string | undefined;
}

export interface ResolveElectronBinaryOverrides extends Partial<ElectronInstallDependencies> {
  readonly install?: (electronDirectory: string) => boolean;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => void;
}

interface LockClock {
  readonly now: () => number;
  readonly sleep: (milliseconds: number) => void;
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function sleepSync(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function defaultElectronDirectory(): string {
  return dirname(require.resolve("electron/package.json"));
}

const MACOS_HELPERS = [
  "Electron Helper",
  "Electron Helper (GPU)",
  "Electron Helper (Plugin)",
  "Electron Helper (Renderer)",
];

export function requiredElectronFiles(
  platform: NodeJS.Platform,
  executableRelativePath: string,
): string[] {
  const files = [join("dist", executableRelativePath)];
  if (platform === "darwin") {
    const frameworks = join("dist", "Electron.app", "Contents", "Frameworks");
    files.push(join(frameworks, "Electron Framework.framework", "Electron Framework"));
    for (const helper of MACOS_HELPERS) {
      files.push(join(frameworks, `${helper}.app`, "Contents", "MacOS", helper));
    }
  }
  return files;
}

function readExecutablePath(electronDirectory: string): string | undefined {
  const pathFile = join(electronDirectory, "path.txt");
  if (!existsSync(pathFile)) return undefined;
  const value = readFileSync(pathFile, "utf8").trim();
  return value === "" ? undefined : value;
}

const MH_MAGIC_64 = 0xfeedfacf;
const FAT_MAGIC = 0xcafebabe;
const LC_SEGMENT_64 = 0x19;

function readBytes(descriptor: number, position: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const read = readSync(descriptor, buffer, 0, length, position);
  return buffer.subarray(0, read);
}

function sliceProblem(
  descriptor: number,
  sliceOffset: number,
  sliceEnd: number,
): string | undefined {
  const header = readBytes(descriptor, sliceOffset, 32);
  if (header.length < 32 || header.readUInt32LE(0) !== MH_MAGIC_64) return "not a 64-bit Mach-O";
  const commandsSize = header.readUInt32LE(20);
  const commands = readBytes(descriptor, sliceOffset + 32, commandsSize);
  if (commands.length < commandsSize) return "load commands are cut short";
  let cursor = 0;
  for (let index = 0; index < header.readUInt32LE(16); index += 1) {
    if (cursor + 8 > commands.length) return "load commands are cut short";
    const command = commands.readUInt32LE(cursor);
    const commandSize = commands.readUInt32LE(cursor + 4);
    if (commandSize < 8) return "load command has an invalid size";
    if (command === LC_SEGMENT_64) {
      const segmentEnd =
        sliceOffset +
        Number(commands.readBigUInt64LE(cursor + 40)) +
        Number(commands.readBigUInt64LE(cursor + 48));
      if (segmentEnd > sliceEnd) return "a segment extends beyond the end of the file";
    }
    cursor += commandSize;
  }
  return undefined;
}

export function machOProblem(filePath: string): string | undefined {
  const descriptor = openSync(filePath, "r");
  try {
    const size = fstatSync(descriptor).size;
    const magic = readBytes(descriptor, 0, 8);
    if (magic.length < 8) return "the file is empty or cut short";
    if (magic.readUInt32BE(0) !== FAT_MAGIC) return sliceProblem(descriptor, 0, size);
    const architectures = magic.readUInt32BE(4);
    const table = readBytes(descriptor, 8, architectures * 20);
    if (table.length < architectures * 20) return "the architecture table is cut short";
    for (let index = 0; index < architectures; index += 1) {
      const offset = table.readUInt32BE(index * 20 + 8);
      const sliceEnd = offset + table.readUInt32BE(index * 20 + 12);
      if (sliceEnd > size) return "an architecture slice extends beyond the end of the file";
      const problem = sliceProblem(descriptor, offset, sliceEnd);
      if (problem !== undefined) return problem;
    }
    return undefined;
  } finally {
    closeSync(descriptor);
  }
}

function runElectronInstaller(electronDirectory: string): boolean {
  const result = spawnSync(process.execPath, [join(electronDirectory, "install.js")], {
    cwd: electronDirectory,
    stdio: ["ignore", "inherit", "inherit"],
  });
  return result.status === 0;
}

export function inspectElectronInstall(
  dependencies: ElectronInstallDependencies,
): string | undefined {
  const { electronDirectory, platform, binaryProblem } = dependencies;
  const executableRelativePath = readExecutablePath(electronDirectory);
  if (executableRelativePath === undefined) return "path.txt is missing";
  for (const file of requiredElectronFiles(platform, executableRelativePath)) {
    const fullPath = join(electronDirectory, file);
    if (!existsSync(fullPath)) return `${file} is missing`;
    if (platform === "darwin") {
      const problem = binaryProblem(fullPath);
      if (problem !== undefined) return `${file}: ${problem}`;
    }
  }
  return undefined;
}

function lockHolderIsGone(lockDirectory: string): boolean {
  let holder: number;
  try {
    holder = Number(readFileSync(join(lockDirectory, "pid"), "utf8"));
  } catch {
    return false;
  }
  if (!Number.isInteger(holder) || holder <= 0) return false;
  try {
    process.kill(holder, 0);
    return false;
  } catch (error) {
    return errorCode(error) === "ESRCH";
  }
}

function acquireLock(lockDirectory: string, { now, sleep }: LockClock): void {
  const deadline = now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      mkdirSync(lockDirectory);
      writeFileSync(join(lockDirectory, "pid"), String(process.pid));
      return;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
    let age = 0;
    try {
      age = now() - statSync(lockDirectory).mtimeMs;
    } catch {
      continue;
    }
    if (age > STALE_LOCK_MS || lockHolderIsGone(lockDirectory)) {
      rmSync(lockDirectory, { recursive: true, force: true });
      continue;
    }
    if (now() > deadline) {
      throw new Error(
        `Timed out waiting for another process to install Electron (${lockDirectory})`,
      );
    }
    sleep(250);
  }
}

export function resolveElectronBinary(overrides: ResolveElectronBinaryOverrides = {}): string {
  const dependencies = {
    electronDirectory: overrides.electronDirectory ?? defaultElectronDirectory(),
    platform: overrides.platform ?? process.platform,
    binaryProblem: overrides.binaryProblem ?? machOProblem,
    install: overrides.install ?? runElectronInstaller,
    now: overrides.now ?? Date.now,
    sleep: overrides.sleep ?? sleepSync,
  };
  const { electronDirectory, install } = dependencies;
  const executableFor = (): string =>
    join(electronDirectory, "dist", readExecutablePath(electronDirectory) ?? "");

  if (verifiedPaths.has(electronDirectory)) return executableFor();
  if (inspectElectronInstall(dependencies) === undefined) {
    verifiedPaths.add(electronDirectory);
    return executableFor();
  }

  const lockDirectory = join(electronDirectory, ".enduragent-install.lock");
  acquireLock(lockDirectory, dependencies);
  try {
    let problem = inspectElectronInstall(dependencies);
    if (problem !== undefined) {
      rmSync(join(electronDirectory, "dist"), { recursive: true, force: true });
      rmSync(join(electronDirectory, "path.txt"), { force: true });
      const installed = install(electronDirectory);
      problem = installed ? inspectElectronInstall(dependencies) : "install.js failed";
    }
    if (problem !== undefined) {
      throw new Error(
        `Electron is not installed correctly in ${electronDirectory}: ${problem}. ` +
          "Run `pnpm install` in the repository root and try again.",
      );
    }
  } finally {
    rmSync(lockDirectory, { recursive: true, force: true });
  }
  verifiedPaths.add(electronDirectory);
  return executableFor();
}
