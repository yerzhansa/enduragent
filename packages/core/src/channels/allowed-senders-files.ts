import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { constants as fsConstants } from "node:fs";
import { dirname } from "node:path";
import { TextDecoder } from "node:util";
import {
  WindowsPrivatePathPolicyError,
  assertWindowsPrivateDirectoryStable,
  assertWindowsPrivateFileBinding,
  assertWindowsPrivateFileMetadata,
  assertWindowsPrivatePathRead,
  bindWindowsPrivateDirectory,
  classifyWindowsPrivatePathFailure,
  sameWindowsPrivatePathIdentity,
  windowsPrivatePathIdentity,
  type WindowsPrivateDirectoryBinding,
  type WindowsPrivatePathIdentity,
  type WindowsPrivatePathPolicyStage,
} from "../io/windows-private-path-policy.js";

export const MAX_ALLOWED_SENDERS_FILE_BYTES = 1_048_576;
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

export type AllowedSendersStorageContext =
  | { readonly platform: "win32"; readonly windowsDirectory: WindowsPrivateDirectoryBinding }
  | { readonly platform: Exclude<NodeJS.Platform, "win32"> };

export function attemptCleanup(cleanup: () => void): boolean {
  try {
    cleanup();
    return true;
  } catch {
    return false;
  }
}

export function assertWindowsIdentity(expected: WindowsPrivatePathIdentity, metadata: Stats): void {
  if (!sameWindowsPrivatePathIdentity(expected, windowsPrivatePathIdentity(metadata))) {
    throw new WindowsPrivatePathPolicyError("binding-check", "corruption");
  }
}

function assertWindowsDescriptorBound(
  descriptor: number,
  directory: WindowsPrivateDirectoryBinding,
  path: string,
  identity: WindowsPrivatePathIdentity,
): void {
  const metadata = fstatSync(descriptor);
  assertWindowsPrivateFileMetadata(metadata);
  assertWindowsIdentity(identity, metadata);
  assertWindowsPrivateFileBinding(directory, path, identity);
}

export function readWindowsAllowedSendersFile(dataDir: string, path: string): string | null {
  let descriptor: number | undefined;
  let contents: Buffer | undefined;
  try {
    const directory = bindWindowsPrivateDirectory(dirname(dataDir), dataDir);
    let beforeOpen;
    try {
      beforeOpen = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        assertWindowsPrivateDirectoryStable(directory);
        return null;
      }
      throw error;
    }
    assertWindowsPrivateFileMetadata(beforeOpen);
    assertWindowsPrivatePathRead({
      bounded:
        Number.isSafeInteger(beforeOpen.size) && beforeOpen.size <= MAX_ALLOWED_SENDERS_FILE_BYTES,
      identityStable: true,
      contentValid: true,
      authenticatedHomeBinding: true,
    });
    const expectedIdentity = windowsPrivatePathIdentity(beforeOpen);
    assertWindowsPrivateFileBinding(directory, path, expectedIdentity);
    descriptor = openSync(path, fsConstants.O_RDONLY);
    const opened = fstatSync(descriptor);
    assertWindowsPrivateFileMetadata(opened);
    assertWindowsPrivatePathRead({
      bounded: Number.isSafeInteger(opened.size) && opened.size <= MAX_ALLOWED_SENDERS_FILE_BYTES,
      identityStable: sameWindowsPrivatePathIdentity(
        expectedIdentity,
        windowsPrivatePathIdentity(opened),
      ),
      contentValid: true,
      authenticatedHomeBinding: true,
    });
    assertWindowsPrivateFileBinding(directory, path, windowsPrivatePathIdentity(opened));
    contents = Buffer.allocUnsafe(opened.size);
    let offset = 0;
    while (offset < contents.length) {
      const bytesRead = readSync(descriptor, contents, offset, contents.length - offset, offset);
      if (bytesRead <= 0) {
        throw new WindowsPrivatePathPolicyError("read-check", "corruption");
      }
      offset += bytesRead;
    }
    const probe = Buffer.allocUnsafe(1);
    const extraBytes = readSync(descriptor, probe, 0, probe.length, offset);
    probe.fill(0);
    const afterRead = fstatSync(descriptor);
    assertWindowsPrivateFileMetadata(afterRead);
    const current = assertWindowsPrivateFileBinding(
      directory,
      path,
      windowsPrivatePathIdentity(afterRead),
    );
    assertWindowsPrivatePathRead({
      bounded: true,
      identityStable:
        sameWindowsPrivatePathIdentity(expectedIdentity, windowsPrivatePathIdentity(opened)) &&
        sameWindowsPrivatePathIdentity(
          windowsPrivatePathIdentity(opened),
          windowsPrivatePathIdentity(afterRead),
        ) &&
        opened.size === afterRead.size &&
        opened.size === current.size &&
        opened.mtimeMs === afterRead.mtimeMs &&
        opened.mtimeMs === current.mtimeMs &&
        opened.ctimeMs === afterRead.ctimeMs &&
        opened.ctimeMs === current.ctimeMs,
      contentValid: offset === opened.size && extraBytes === 0,
      authenticatedHomeBinding: true,
    });
    assertWindowsPrivateDirectoryStable(directory);
    closeSync(descriptor);
    descriptor = undefined;
    let result: string;
    try {
      result = STRICT_UTF8_DECODER.decode(contents);
    } catch {
      throw new WindowsPrivatePathPolicyError("read-check", "corruption");
    }
    contents.fill(0);
    contents = undefined;
    return result;
  } catch (error) {
    throw classifyWindowsPrivatePathFailure("read-check", error);
  } finally {
    contents?.fill(0);
    const openDescriptor = descriptor;
    if (openDescriptor !== undefined) attemptCleanup(() => closeSync(openDescriptor));
  }
}

export function writeClaimFile(
  path: string,
  content: string,
  context: AllowedSendersStorageContext,
): void {
  let descriptor: number | undefined;
  let stage: WindowsPrivatePathPolicyStage = "content-write";
  try {
    descriptor = openSync(
      path,
      fsConstants.O_CREAT |
        fsConstants.O_EXCL |
        fsConstants.O_WRONLY |
        (context.platform === "win32" ? 0 : fsConstants.O_NOFOLLOW),
      0o600,
    );
    let windowsIdentity: WindowsPrivatePathIdentity | undefined;
    if (context.platform === "win32") {
      const opened = fstatSync(descriptor);
      assertWindowsPrivateFileMetadata(opened);
      windowsIdentity = windowsPrivatePathIdentity(opened);
      assertWindowsPrivateFileBinding(context.windowsDirectory, path, windowsIdentity);
    }
    writeFileSync(descriptor, content, "utf8");
    if (context.platform === "win32" && windowsIdentity !== undefined) {
      assertWindowsDescriptorBound(descriptor, context.windowsDirectory, path, windowsIdentity);
    }
    stage = "file-flush";
    fsyncSync(descriptor);
    if (context.platform === "win32" && windowsIdentity !== undefined) {
      assertWindowsDescriptorBound(descriptor, context.windowsDirectory, path, windowsIdentity);
      assertWindowsPrivateDirectoryStable(context.windowsDirectory);
    }
    closeSync(descriptor);
    descriptor = undefined;
  } catch (error) {
    const openDescriptor = descriptor;
    if (openDescriptor !== undefined) attemptCleanup(() => closeSync(openDescriptor));
    attemptCleanup(() => unlinkSync(path));
    throw context.platform === "win32" ? classifyWindowsPrivatePathFailure(stage, error) : error;
  }
}

export function writeWindowsFileDurably(
  path: string,
  contents: string,
  directory: WindowsPrivateDirectoryBinding,
): WindowsPrivatePathIdentity {
  let descriptor: number | undefined;
  let identity: WindowsPrivatePathIdentity | undefined;
  let stage: WindowsPrivatePathPolicyStage = "content-write";
  try {
    assertWindowsPrivateDirectoryStable(directory);
    let beforeOpen;
    try {
      beforeOpen = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (beforeOpen === undefined) {
      descriptor = openSync(
        path,
        fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
        0o600,
      );
      const opened = fstatSync(descriptor);
      assertWindowsPrivateFileMetadata(opened);
      identity = windowsPrivatePathIdentity(opened);
    } else {
      assertWindowsPrivateFileMetadata(beforeOpen);
      identity = windowsPrivatePathIdentity(beforeOpen);
      assertWindowsPrivateFileBinding(directory, path, identity);
      descriptor = openSync(path, fsConstants.O_WRONLY);
      assertWindowsDescriptorBound(descriptor, directory, path, identity);
      ftruncateSync(descriptor, 0);
    }
    assertWindowsPrivateFileBinding(directory, path, identity);
    writeFileSync(descriptor, contents, "utf8");
    assertWindowsDescriptorBound(descriptor, directory, path, identity);
    stage = "file-flush";
    fsyncSync(descriptor);
    assertWindowsDescriptorBound(descriptor, directory, path, identity);
    assertWindowsPrivateDirectoryStable(directory);
    closeSync(descriptor);
    descriptor = undefined;
    return identity;
  } catch (error) {
    throw classifyWindowsPrivatePathFailure(stage, error);
  } finally {
    const openDescriptor = descriptor;
    if (openDescriptor !== undefined) attemptCleanup(() => closeSync(openDescriptor));
  }
}
