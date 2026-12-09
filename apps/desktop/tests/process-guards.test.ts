import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  installDesktopParentStdinExitGuard,
  installDesktopProcessGuards,
  installDesktopStdioErrorGuard,
} from "../src/main/process-guards.js";

class FakeStdin extends EventEmitter {
  destroyed = false;
  readable = true;
  resumed = false;
  unreffed = false;

  resume(): this {
    this.resumed = true;
    return this;
  }

  unref(): this {
    this.unreffed = true;
    return this;
  }
}

describe("desktop stdio error guard", () => {
  it.each(["EPIPE", "EIO", "ERR_STREAM_DESTROYED"] as const)(
    "swallows broken-pipe %s errors emitted on stdout and stderr",
    (code) => {
      const stdout = new EventEmitter();
      const stderr = new EventEmitter();
      installDesktopStdioErrorGuard([stdout, stderr]);

      const stdoutError = Object.assign(new Error(`write ${code}`), { code });
      const stderrError = Object.assign(new Error(`write ${code}`), { code });

      expect(() => stdout.emit("error", stdoutError)).not.toThrow();
      expect(() => stderr.emit("error", stderrError)).not.toThrow();
    },
  );

  it("rethrows non-pipe stream errors", () => {
    const stderr = new EventEmitter();
    installDesktopStdioErrorGuard([stderr]);

    const unexpected = Object.assign(new Error("permission denied"), { code: "EACCES" });
    expect(() => stderr.emit("error", unexpected)).toThrow("permission denied");
  });

  it("ignores undefined streams", () => {
    expect(() => installDesktopStdioErrorGuard([undefined, undefined])).not.toThrow();
  });
});

describe("desktop parent stdin exit guard", () => {
  it("does nothing when disabled", () => {
    const stdin = new FakeStdin();
    const exit = vi.fn();

    installDesktopParentStdinExitGuard({ enabled: false, stdin, exit });
    stdin.emit("end");

    expect(stdin.resumed).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });

  it.each(["end", "close", "error"] as const)(
    "exits once with code 0 when parent stdin emits %s",
    (event) => {
      const stdin = new FakeStdin();
      const exit = vi.fn();

      installDesktopParentStdinExitGuard({ enabled: true, stdin, exit });
      expect(stdin.resumed).toBe(true);
      expect(stdin.unreffed).toBe(true);

      stdin.emit(event);
      stdin.emit("close");

      expect(exit).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
    },
  );

  it("exits immediately if stdin is already destroyed or unreadable", () => {
    const stdin = new FakeStdin();
    stdin.destroyed = true;
    const exit = vi.fn();

    installDesktopParentStdinExitGuard({ enabled: true, stdin, exit });

    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("installDesktopProcessGuards disables stdin exit in security smoke mode", () => {
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    const stdin = new FakeStdin();
    const exit = vi.fn();

    installDesktopProcessGuards({
      env: { ENDURAGENT_EXIT_ON_PARENT_STDIN_EOF: "1" },
      argv: ["electron", "--desktop-security-smoke"],
      stdout,
      stderr,
      stdin,
      exit,
    });
    stdin.emit("end");

    expect(stdin.resumed).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(() =>
      stderr.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })),
    ).not.toThrow();
  });
});
