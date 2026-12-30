import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logDesktopStartupFailure } from "../src/main/startup-failure.js";

const scratchDirectories: string[] = [];

async function scratch(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "enduragent-desktop-startup-failure-"));
  scratchDirectories.push(path);
  return path;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    scratchDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("desktop startup failure", () => {
  it("writes the classified error to the durable app log", async () => {
    const root = await scratch();
    const error = new TypeError("synthetic startup failure");
    error.stack = "TypeError: synthetic startup failure\n    at synthetic-startup.ts:1:1";
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    logDesktopStartupFailure(error, root);

    const lines = (await readFile(join(root, "logs", "log.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "error",
      component: "desktop",
      event: "startup_failed",
      err: {
        name: "TypeError",
      },
    });
    expect(JSON.stringify(lines)).not.toContain(error.message);
    expect(lines[0]?.err).not.toHaveProperty("stack");
  });
});
