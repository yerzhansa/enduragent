import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertStandaloneX64Module,
  buildWindowsStoreBinding,
  copyWindowsStoreBindingToAsarStaging,
} from "../scripts/build-windows-store-binding.js";

const X64 = 0x8664;
const ARM64 = 0xaa64;
const DLL = 0x2022;
const EXECUTABLE = 0x0022;

function image(machine: number, characteristics: number, imports: string): Buffer {
  const header = Buffer.alloc(0x80);
  header.write("MZ", 0, "latin1");
  header.writeUInt32LE(0x40, 0x3c);
  header.write("PE\0\0", 0x40, "latin1");
  header.writeUInt16LE(machine, 0x44);
  header.writeUInt16LE(characteristics, 0x56);
  return Buffer.concat([header, Buffer.from(imports, "latin1")]);
}

describe("Windows Store module build", () => {
  it.each(["darwin", "linux"] as const)("builds and stages nothing on %s", async (platform) => {
    const root = await mkdtemp(join(tmpdir(), "windows-store-build-"));
    try {
      await expect(buildWindowsStoreBinding(root, platform)).resolves.toBeUndefined();
      await expect(
        copyWindowsStoreBindingToAsarStaging(root, join(root, "asar"), platform),
      ).resolves.toBeUndefined();
      await expect(readdir(root)).resolves.toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("accepts an x64 library that needs only Windows", () => {
    expect(() =>
      assertStandaloneX64Module(image(X64, DLL, "KERNEL32.dll\0api-ms-win-core-winrt-l1-1-0.dll")),
    ).not.toThrow();
  });

  it.each([
    ["another file", Buffer.from("not a module"), "is not a Windows image"],
    ["another processor", image(ARM64, DLL, ""), "is not an x64 library"],
    ["a program", image(X64, EXECUTABLE, ""), "is not an x64 library"],
    ["the C++ runtime", image(X64, DLL, "VCRUNTIME140_1.dll"), "depends on VCRUNTIME140_1.dll"],
    ["the C++ library", image(X64, DLL, "MSVCP140.dll"), "depends on MSVCP140.dll"],
    ["node.exe", image(X64, DLL, "node.exe"), "depends on node.exe"],
  ])("rejects %s", (_label, bytes, message) => {
    expect(() => assertStandaloneX64Module(bytes)).toThrow(message);
  });
});
