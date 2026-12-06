import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("node:child_process");
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("selfUpdate", () => {
  it("returns after installing so the bot can shut down cleanly instead of exiting", async () => {
    const execSync = vi.fn();
    vi.resetModules();
    vi.doMock("node:child_process", async () => ({
      ...(await vi.importActual<typeof import("node:child_process")>("node:child_process")),
      execSync,
    }));
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { selfUpdate } = await import("../src/updater.js");

    selfUpdate("cycling-coach", "2026.5.10");

    expect(execSync).toHaveBeenCalledWith(expect.stringContaining("cycling-coach@2026.5.10"), {
      stdio: "inherit",
    });
    expect(exit).not.toHaveBeenCalled();
  });

  it("lets a failed install reach the caller", async () => {
    const execSync = vi.fn(() => {
      throw new Error("npm install failed");
    });
    vi.resetModules();
    vi.doMock("node:child_process", async () => ({
      ...(await vi.importActual<typeof import("node:child_process")>("node:child_process")),
      execSync,
    }));
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { selfUpdate } = await import("../src/updater.js");

    expect(() => selfUpdate("cycling-coach", "2026.5.10")).toThrow("npm install failed");
    expect(exit).not.toHaveBeenCalled();
  });
});
