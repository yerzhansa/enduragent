import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../src/memory/store.js";

describe("Memory — data directory permissions", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "cc-memory-perms-"));
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("creates memory/ and plans/ with owner-only 0o700", () => {
    new Memory(dataDir);

    expect(statSync(join(dataDir, "memory")).mode & 0o777).toBe(0o700);
    expect(statSync(join(dataDir, "plans")).mode & 0o777).toBe(0o700);
  });

  it("writes MEMORY.md with owner-only 0o600", () => {
    const memory = new Memory(dataDir);
    memory.writeSection("health", "Resting HR 44, HRV 92ms");

    expect(statSync(join(dataDir, "memory", "MEMORY.md")).mode & 0o777).toBe(0o600);
  });
});

describe("Memory with Windows line endings", () => {
  it("reads a section of a CRLF-encoded MEMORY.md (Windows-authored or pasted from Word)", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "cc-memory-crlf-"));
    try {
      const memory = new Memory(dataDir);
      writeFileSync(
        join(dataDir, "memory", "MEMORY.md"),
        "## profile\r\nFTP 247W, 72kg\r\n## schedule\r\nMon, Wed, Fri\r\n",
        "utf-8",
      );

      expect(memory.readSection("profile")).toBe("FTP 247W, 72kg");
      expect(memory.readSection("schedule")).toBe("Mon, Wed, Fri");
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
