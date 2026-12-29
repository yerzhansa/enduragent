import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WINDOWS_STORE_BINDING_ASAR_PATH } from "./package-inventory.mjs";

const canonicalDesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_DIRECTORY = "native/windows-store-binding";
const SOURCES = ["windows-store-binding.cc", "store-call.cc"];
const COMMAND_TIMEOUT_MS = 300_000;
const PE_MACHINE_X64 = 0x8664;
const PE_CHARACTERISTIC_DLL = 0x2000;

export const WINDOWS_STORE_BINDING_FILE = "windows-store-binding.node";
export const WINDOWS_STORE_BINDING_BUILD_DIRECTORY = "dist/windows-store-binding";

export function windowsStoreBindingBuildPath(desktopRoot = canonicalDesktopRoot): string {
  return join(desktopRoot, WINDOWS_STORE_BINDING_BUILD_DIRECTORY, WINDOWS_STORE_BINDING_FILE);
}

export function assertStandaloneX64Module(bytes: Buffer): void {
  const header = bytes.length >= 0x40 ? bytes.readUInt32LE(0x3c) : bytes.length;
  if (
    header + 24 > bytes.length ||
    bytes.toString("latin1", 0, 2) !== "MZ" ||
    bytes.toString("latin1", header, header + 4) !== "PE\0\0"
  ) {
    throw new Error("Windows Store module is not a Windows image");
  }
  if (
    bytes.readUInt16LE(header + 4) !== PE_MACHINE_X64 ||
    (bytes.readUInt16LE(header + 22) & PE_CHARACTERISTIC_DLL) === 0
  ) {
    throw new Error("Windows Store module is not an x64 library");
  }
  // CI machines have the Visual C++ runtime, but an athlete's PC may not.
  const dependency = /(?:vcruntime|msvcp|ucrtbase|node)[\w-]*\.(?:dll|exe)/iu.exec(
    bytes.toString("latin1"),
  );
  if (dependency !== null) {
    throw new Error(`Windows Store module depends on ${dependency[0]}`);
  }
}

function output(command: string, args: readonly string[], verbatim = false): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: COMMAND_TIMEOUT_MS,
    windowsVerbatimArguments: verbatim,
  });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error("Visual Studio C++ build tools are required to build the Windows Store module");
  }
  return result.stdout;
}

function compilerEnvironment(): NodeJS.ProcessEnv {
  const vswhere = join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft Visual Studio/Installer/vswhere.exe",
  );
  const installation = output(vswhere, [
    "-latest",
    "-products",
    "*",
    "-requires",
    "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
    "-property",
    "installationPath",
  ]).trim();
  if (installation.length === 0) {
    throw new Error("Visual Studio C++ build tools are required to build the Windows Store module");
  }
  const variables = join(installation, "VC\\Auxiliary\\Build\\vcvars64.bat");
  const listing = output("cmd.exe", ["/d", "/s", "/c", `"call "${variables}" >nul && set"`], true);
  return Object.fromEntries(
    listing
      .split(/\r?\n/u)
      .map((line) => /^([^=]+)=(.*)$/u.exec(line))
      .flatMap((match) => (match === null ? [] : [[match[1], match[2]]])),
  );
}

export async function buildWindowsStoreBinding(
  desktopRoot = canonicalDesktopRoot,
  platform: NodeJS.Platform = process.platform,
): Promise<string | undefined> {
  if (platform !== "win32") return undefined;
  const buildRoot = join(desktopRoot, WINDOWS_STORE_BINDING_BUILD_DIRECTORY);
  const temporaryRoot = join(desktopRoot, "dist", `.windows-store-binding-${process.pid}`);
  await rm(temporaryRoot, { recursive: true, force: true });
  await mkdir(join(temporaryRoot, "objects"), { recursive: true });
  try {
    const temporaryBinding = join(temporaryRoot, WINDOWS_STORE_BINDING_FILE);
    const compile = spawnSync(
      "cl.exe",
      [
        "/nologo",
        "/std:c++20",
        "/permissive-",
        "/utf-8",
        "/EHsc",
        "/O2",
        "/MT",
        "/W4",
        "/WX",
        "/external:anglebrackets",
        "/external:W0",
        "/guard:cf",
        "/DUNICODE",
        "/DNOMINMAX",
        "/DWIN32_LEAN_AND_MEAN",
        `/Fo${join(temporaryRoot, "objects")}\\`,
        ...SOURCES.map((source) => join(desktopRoot, SOURCE_DIRECTORY, source)),
        "/LD",
        `/Fe${temporaryBinding}`,
        "/link",
        "/NOLOGO",
        "/MACHINE:X64",
        "/guard:cf",
        `/IMPLIB:${join(temporaryRoot, "objects", "windows-store-binding.lib")}`,
        "WindowsApp.lib",
        "kernel32.lib",
      ],
      {
        cwd: temporaryRoot,
        encoding: "utf8",
        env: compilerEnvironment(),
        timeout: COMMAND_TIMEOUT_MS,
      },
    );
    if (compile.error !== undefined || compile.status !== 0) {
      process.stderr.write(`${compile.stdout ?? ""}${compile.stderr ?? ""}`);
      throw new Error("Windows Store module compilation failed");
    }
    assertStandaloneX64Module(await readFile(temporaryBinding));
    await rm(join(temporaryRoot, "objects"), { recursive: true, force: true });
    await rm(buildRoot, { recursive: true, force: true });
    await rename(temporaryRoot, buildRoot);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
  return windowsStoreBindingBuildPath(desktopRoot);
}

export async function copyWindowsStoreBindingToAsarStaging(
  desktopRoot: string,
  asarRoot: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | undefined> {
  if (platform !== "win32") return undefined;
  const target = join(asarRoot, WINDOWS_STORE_BINDING_ASAR_PATH);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(windowsStoreBindingBuildPath(desktopRoot), target);
  return target;
}
