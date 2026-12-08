import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeSync,
  type Stats,
} from "node:fs";
import { win32 } from "node:path";

import { readEnvironmentValue } from "./env.js";
import { ClaudeCliWindowsMcpConfigError, windowsMcpConfigError } from "./errors.js";

const WINDOWS_COMMAND_UNSAFE_CHARACTER_PATTERN = /["&|<>^%!()]/u;
const WINDOWS_MCP_CONFIG_ROOT = ".enduragent";
const WINDOWS_MCP_CONFIG_PREFIX = "claude-cli-mcp-";
const WINDOWS_MCP_CONFIG_FILE = "mcp.json";

interface WindowsPrivatePathIdentity {
  readonly dev: number | bigint;
  readonly ino: number | bigint;
}

interface WindowsPrivateDirectoryBinding {
  readonly path: string;
  readonly parentPath: string;
  readonly identity: WindowsPrivatePathIdentity;
  readonly parentIdentity: WindowsPrivatePathIdentity;
}

export interface WindowsMcpConfigFileSystem {
  readonly closeSync: typeof closeSync;
  readonly fstatSync: typeof fstatSync;
  readonly fsyncSync: typeof fsyncSync;
  readonly lstatSync: typeof lstatSync;
  readonly mkdirSync: typeof mkdirSync;
  readonly mkdtempSync: typeof mkdtempSync;
  readonly openSync: typeof openSync;
  readonly realpathSync: typeof realpathSync;
  readonly rmdirSync: typeof rmdirSync;
  readonly unlinkSync: typeof unlinkSync;
  readonly writeSync: typeof writeSync;
}

export type WindowsMcpConfigFileSystemDeps = Partial<WindowsMcpConfigFileSystem>;

const nodeWindowsMcpConfigFileSystem: WindowsMcpConfigFileSystem = {
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeSync,
};

function windowsMcpConfigFileSystem(
  deps: WindowsMcpConfigFileSystemDeps = {},
): WindowsMcpConfigFileSystem {
  return { ...nodeWindowsMcpConfigFileSystem, ...deps };
}

export function safeWindowsCommandText(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false;
  }
  return !WINDOWS_COMMAND_UNSAFE_CHARACTER_PATTERN.test(value);
}

function privatePathIdentity(metadata: Stats): WindowsPrivatePathIdentity {
  return { dev: metadata.dev, ino: metadata.ino };
}

function samePrivatePathIdentity(
  left: WindowsPrivatePathIdentity,
  right: WindowsPrivatePathIdentity,
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function assertPrivateDirectoryMetadata(metadata: Stats): void {
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error("private directory");
}

function assertPrivateFileMetadata(metadata: Stats): void {
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.nlink !== 1) {
    throw new Error("private file");
  }
}

function observePrivateDirectory(
  parentPath: string,
  path: string,
  fileSystem: WindowsMcpConfigFileSystem,
): WindowsPrivateDirectoryBinding {
  const parentBefore = fileSystem.lstatSync(parentPath);
  const parentPhysicalPath = fileSystem.realpathSync(parentPath);
  const parentPhysical = fileSystem.lstatSync(parentPhysicalPath);
  const parentAfter = fileSystem.lstatSync(parentPath);
  const before = fileSystem.lstatSync(path);
  const physicalPath = fileSystem.realpathSync(path);
  const physical = fileSystem.lstatSync(physicalPath);
  const after = fileSystem.lstatSync(path);
  const physicalParent = fileSystem.lstatSync(win32.dirname(physicalPath));
  for (const metadata of [
    parentBefore,
    parentPhysical,
    parentAfter,
    before,
    physical,
    after,
    physicalParent,
  ]) {
    assertPrivateDirectoryMetadata(metadata);
  }
  const parentIdentity = privatePathIdentity(parentBefore);
  const identity = privatePathIdentity(before);
  if (
    !samePrivatePathIdentity(parentIdentity, privatePathIdentity(parentPhysical)) ||
    !samePrivatePathIdentity(parentIdentity, privatePathIdentity(parentAfter)) ||
    !samePrivatePathIdentity(identity, privatePathIdentity(physical)) ||
    !samePrivatePathIdentity(identity, privatePathIdentity(after)) ||
    !samePrivatePathIdentity(parentIdentity, privatePathIdentity(physicalParent))
  ) {
    throw new Error("private directory binding");
  }
  return { path, parentPath, identity, parentIdentity };
}

function assertPrivateDirectoryStable(
  binding: WindowsPrivateDirectoryBinding,
  fileSystem: WindowsMcpConfigFileSystem,
): void {
  const observed = observePrivateDirectory(binding.parentPath, binding.path, fileSystem);
  if (
    !samePrivatePathIdentity(binding.identity, observed.identity) ||
    !samePrivatePathIdentity(binding.parentIdentity, observed.parentIdentity)
  ) {
    throw new Error("private directory stability");
  }
}

function assertPrivateFileBinding(
  directory: WindowsPrivateDirectoryBinding,
  path: string,
  expectedIdentity: WindowsPrivatePathIdentity,
  fileSystem: WindowsMcpConfigFileSystem,
): void {
  assertPrivateDirectoryStable(directory, fileSystem);
  const before = fileSystem.lstatSync(path);
  const physicalPath = fileSystem.realpathSync(path);
  const physical = fileSystem.lstatSync(physicalPath);
  const after = fileSystem.lstatSync(path);
  const physicalParent = fileSystem.lstatSync(win32.dirname(physicalPath));
  for (const metadata of [before, physical, after]) assertPrivateFileMetadata(metadata);
  assertPrivateDirectoryMetadata(physicalParent);
  if (
    !samePrivatePathIdentity(expectedIdentity, privatePathIdentity(before)) ||
    !samePrivatePathIdentity(expectedIdentity, privatePathIdentity(physical)) ||
    !samePrivatePathIdentity(expectedIdentity, privatePathIdentity(after)) ||
    !samePrivatePathIdentity(directory.identity, privatePathIdentity(physicalParent))
  ) {
    throw new Error("private file binding");
  }
  assertPrivateDirectoryStable(directory, fileSystem);
}

function missingPath(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function cleanupWindowsMcpConfigFile(
  directory: WindowsPrivateDirectoryBinding,
  filePath: string | undefined,
  fileIdentity: WindowsPrivatePathIdentity | undefined,
  fileSystem: WindowsMcpConfigFileSystem,
): void {
  try {
    assertPrivateDirectoryStable(directory, fileSystem);
    if (filePath !== undefined) {
      let exists = true;
      try {
        fileSystem.lstatSync(filePath);
      } catch (error) {
        if (!missingPath(error)) throw error;
        exists = false;
      }
      if (exists) {
        try {
          if (fileIdentity === undefined) throw new Error("private file identity");
          assertPrivateFileBinding(directory, filePath, fileIdentity, fileSystem);
          fileSystem.unlinkSync(filePath);
        } catch (error) {
          if (!missingPath(error)) throw error;
        }
      }
    }
    assertPrivateDirectoryStable(directory, fileSystem);
    fileSystem.rmdirSync(directory.path);
  } catch {
    throw windowsMcpConfigError("cleanup");
  }
}

export interface WindowsMcpConfigFile {
  readonly commandPath: string;
  cleanup(): void;
}

export interface CreateWindowsMcpConfigFileInput {
  readonly contents: string;
  readonly env: NodeJS.ProcessEnv;
  readonly fileSystem?: WindowsMcpConfigFileSystemDeps;
}

export function createWindowsMcpConfigFile(
  input: CreateWindowsMcpConfigFileInput,
): WindowsMcpConfigFile {
  const fileSystem = windowsMcpConfigFileSystem(input.fileSystem);
  let stage: "private-path" | "content-write" = "private-path";
  let directory: WindowsPrivateDirectoryBinding | undefined;
  let filePath: string | undefined;
  let fileIdentity: WindowsPrivatePathIdentity | undefined;
  let descriptor: number | undefined;
  let contents: Buffer | undefined;
  try {
    const configuredProfile = readEnvironmentValue(input.env, "USERPROFILE", "win32");
    if (configuredProfile === undefined || configuredProfile === "") throw new Error("profile");
    const profile = win32.resolve(configuredProfile);
    const profileParent = win32.dirname(profile);
    if (
      profileParent === profile ||
      !win32.isAbsolute(profile) ||
      !safeWindowsCommandText(profile)
    ) {
      throw new Error("profile path");
    }
    observePrivateDirectory(profileParent, profile, fileSystem);
    const root = win32.join(profile, WINDOWS_MCP_CONFIG_ROOT);
    fileSystem.mkdirSync(root, { recursive: true, mode: 0o700 });
    const rootBinding = observePrivateDirectory(profile, root, fileSystem);
    const temporary = fileSystem.mkdtempSync(win32.join(root, WINDOWS_MCP_CONFIG_PREFIX));
    const boundDirectory = observePrivateDirectory(rootBinding.path, temporary, fileSystem);
    directory = boundDirectory;
    filePath = win32.join(temporary, WINDOWS_MCP_CONFIG_FILE);
    const commandPath = filePath.replaceAll("\\", "/");
    if (!safeWindowsCommandText(commandPath)) throw new Error("command path");
    stage = "content-write";
    descriptor = fileSystem.openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o600,
    );
    const opened = fileSystem.fstatSync(descriptor);
    assertPrivateFileMetadata(opened);
    fileIdentity = privatePathIdentity(opened);
    assertPrivateFileBinding(directory, filePath, fileIdentity, fileSystem);
    contents = Buffer.from(input.contents, "utf8");
    let offset = 0;
    while (offset < contents.length) {
      const written = fileSystem.writeSync(
        descriptor,
        contents,
        offset,
        contents.length - offset,
        null,
      );
      if (written <= 0) throw new Error("content write");
      offset += written;
    }
    fileSystem.fsyncSync(descriptor);
    const written = fileSystem.fstatSync(descriptor);
    assertPrivateFileMetadata(written);
    if (!samePrivatePathIdentity(fileIdentity, privatePathIdentity(written))) {
      throw new Error("file identity");
    }
    assertPrivateFileBinding(directory, filePath, fileIdentity, fileSystem);
    fileSystem.closeSync(descriptor);
    descriptor = undefined;
    assertPrivateFileBinding(directory, filePath, fileIdentity, fileSystem);
    return {
      commandPath,
      cleanup: () =>
        cleanupWindowsMcpConfigFile(boundDirectory, filePath, fileIdentity, fileSystem),
    };
  } catch {
    let cleanupFailure: ClaudeCliWindowsMcpConfigError | undefined;
    if (descriptor !== undefined) {
      try {
        fileSystem.closeSync(descriptor);
      } catch {
        cleanupFailure = windowsMcpConfigError("cleanup");
      }
    }
    if (directory !== undefined) {
      try {
        cleanupWindowsMcpConfigFile(directory, filePath, fileIdentity, fileSystem);
      } catch (error) {
        cleanupFailure =
          error instanceof ClaudeCliWindowsMcpConfigError
            ? error
            : windowsMcpConfigError("cleanup");
      }
    }
    throw windowsMcpConfigError(stage, cleanupFailure);
  } finally {
    contents?.fill(0);
  }
}
