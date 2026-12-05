import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  inspectElectronInstall,
  machOProblem,
  requiredElectronFiles,
  resolveElectronBinary,
} from "../scripts/electron-binary.js";

const executableRelativePath = "Electron.app/Contents/MacOS/Electron";
let electronDirectory: string;

function machO(segmentEnd: number, fileSize: number): Buffer {
  const file = Buffer.alloc(fileSize);
  file.writeUInt32LE(0xfeedfacf, 0);
  file.writeUInt32LE(1, 16);
  file.writeUInt32LE(72, 20);
  file.writeUInt32LE(0x19, 32);
  file.writeUInt32LE(72, 36);
  file.writeBigUInt64LE(0n, 32 + 40);
  file.writeBigUInt64LE(BigInt(segmentEnd), 32 + 48);
  return file;
}

function writeInstall(binary: Buffer): void {
  writeFileSync(join(electronDirectory, "path.txt"), executableRelativePath);
  for (const file of requiredElectronFiles("darwin", executableRelativePath)) {
    const fullPath = join(electronDirectory, file);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, binary);
  }
}

beforeEach(async () => {
  electronDirectory = await mkdtemp(join(tmpdir(), "electron-binary-"));
});

afterEach(async () => {
  await rm(electronDirectory, { recursive: true, force: true });
});

describe("machOProblem", () => {
  it("accepts a Mach-O whose segments fit in the file", async () => {
    const path = join(electronDirectory, "ok");
    await writeFile(path, machO(4096, 4096));
    expect(machOProblem(path)).toBeUndefined();
  });

  it("rejects a Mach-O cut short by an interrupted unzip, as dyld does", async () => {
    const path = join(electronDirectory, "truncated");
    await writeFile(path, machO(8192, 4096));
    expect(machOProblem(path)).toBe("a segment extends beyond the end of the file");
  });

  it("rejects a fat binary whose slice runs past the file", async () => {
    const path = join(electronDirectory, "fat");
    const header = Buffer.alloc(28);
    header.writeUInt32BE(0xcafebabe, 0);
    header.writeUInt32BE(1, 4);
    header.writeUInt32BE(4096, 16);
    header.writeUInt32BE(4096, 20);
    await writeFile(path, Buffer.concat([header, Buffer.alloc(100)]));
    expect(machOProblem(path)).toBe("an architecture slice extends beyond the end of the file");
  });
});

describe("inspectElectronInstall", () => {
  it("reports a missing framework", async () => {
    await writeFile(join(electronDirectory, "path.txt"), executableRelativePath);
    const executable = join(electronDirectory, "dist", executableRelativePath);
    await mkdir(dirname(executable), { recursive: true });
    await writeFile(executable, machO(4096, 4096));
    expect(
      inspectElectronInstall({
        electronDirectory,
        platform: "darwin",
        binaryProblem: machOProblem,
      }),
    ).toMatch(/Electron Framework is missing$/u);
  });

  it("does not parse binaries off macOS", async () => {
    await writeFile(join(electronDirectory, "path.txt"), "electron");
    await mkdir(join(electronDirectory, "dist"));
    await writeFile(join(electronDirectory, "dist", "electron"), "not a Mach-O");
    expect(
      inspectElectronInstall({ electronDirectory, platform: "linux", binaryProblem: machOProblem }),
    ).toBeUndefined();
  });
});

describe("resolveElectronBinary", () => {
  it("reinstalls a truncated install before returning its path", async () => {
    writeInstall(machO(8192, 4096));
    const installs: string[] = [];
    const executable = resolveElectronBinary({
      electronDirectory,
      platform: "darwin",
      install: (directory) => {
        installs.push(directory);
        writeInstall(machO(4096, 4096));
        return true;
      },
    });
    expect(installs).toEqual([electronDirectory]);
    expect(executable).toBe(join(electronDirectory, "dist", executableRelativePath));
  });

  it("throws instead of returning a path that would crash at launch", async () => {
    writeInstall(machO(8192, 4096));
    expect(() =>
      resolveElectronBinary({ electronDirectory, platform: "darwin", install: () => false }),
    ).toThrow(/install\.js failed\. Run `pnpm install`/u);
    expect(existsSync(join(electronDirectory, ".enduragent-install.lock"))).toBe(false);
  });

  it("waits for another process's install instead of unzipping over it", async () => {
    await mkdir(join(electronDirectory, ".enduragent-install.lock"));
    let waited = 0;
    expect(() =>
      resolveElectronBinary({
        electronDirectory,
        platform: "darwin",
        install: () => {
          throw new Error("must not install while another process holds the lock");
        },
        now: () => waited * 60_000,
        sleep: () => {
          waited += 1;
        },
      }),
    ).toThrow(/Timed out waiting for another process to install Electron/u);
    expect(waited).toBeGreaterThan(0);
  });

  it("reclaims a lock left by a process that died mid-install", async () => {
    const lock = join(electronDirectory, ".enduragent-install.lock");
    await mkdir(lock);
    await writeFile(join(lock, "pid"), "2147483646");
    const installs: string[] = [];
    resolveElectronBinary({
      electronDirectory,
      platform: "darwin",
      install: (directory) => {
        installs.push(directory);
        writeInstall(machO(4096, 4096));
        return true;
      },
      sleep: () => {
        throw new Error("must not wait for a dead holder");
      },
    });
    expect(installs).toEqual([electronDirectory]);
    expect(existsSync(lock)).toBe(false);
  });
});
