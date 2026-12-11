import { describe, expect, it, vi } from "vitest";
import { runWarnOnly } from "./run-warn-only.js";

describe("runWarnOnly", () => {
  it("returns 0 silently when the wrapped command succeeds", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(runWarnOnly(["ok-check", "--", process.execPath, "-e", "process.exit(0)"], {})).toBe(0);
      expect(warnSpy).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("emits a local warning and exits 0 when the wrapped command fails", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      expect(
        runWarnOnly(["check:code-quality", "--", process.execPath, "-e", "process.exit(1)"], {}),
      ).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        "WARNING: check:code-quality failed (exit 1, warn-only)",
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("emits a GitHub Actions warning annotation when GITHUB_ACTIONS is true", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(
        runWarnOnly(
          ["check:ui-tokens", "--", process.execPath, "-e", "process.exit(2)"],
          { GITHUB_ACTIONS: "true" },
        ),
      ).toBe(0);
      expect(logSpy).toHaveBeenCalledWith(
        "::warning::check:ui-tokens failed (exit 2, warn-only)",
      );
    } finally {
      logSpy.mockRestore();
    }
  });
});
