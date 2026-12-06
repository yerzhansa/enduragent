import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CodexLoginOptions } from "../src/agent/codex/oauth.js";

const AUTH_URL = "https://auth.example.test/oauth/authorize?state=synthetic";
const REDIRECT_URL = "http://localhost:1455/auth/callback?code=synthetic-code&state=synthetic";

const prompts = vi.hoisted(() => ({
  note: vi.fn(),
  text: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
const browser = vi.hoisted(() => ({ spawn: vi.fn() }));
const oauth = vi.hoisted(() => ({
  callbackAvailable: true,
  manualInput: new AbortController(),
}));

vi.mock("@clack/prompts", () => ({
  note: prompts.note,
  text: prompts.text,
  isCancel: () => false,
  log: { info: prompts.info, warn: prompts.warn },
}));

vi.mock("node:child_process", () => ({ spawn: browser.spawn }));

vi.mock("../src/agent/codex/oauth.js", () => ({
  loginCodex: async (options: CodexLoginOptions) => {
    options.onAuth({ url: AUTH_URL, callbackAvailable: oauth.callbackAvailable });
    const pasted = await options.onManualCodeInput?.(oauth.manualInput.signal);
    return { access: `access:${pasted}`, refresh: "refresh", expires: 4_102_444_800_000 };
  },
}));

const { runCodexLogin } = await import("../src/auth/openai-codex-login.js");

let originalStdoutTTY: boolean | undefined;

function fakeBrowserProcess(): EventEmitter & { unref: () => void } {
  return Object.assign(new EventEmitter(), { unref: vi.fn() });
}

function settle<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
}

function noteText(): string {
  return prompts.note.mock.calls.map(([message]) => String(message)).join("\n");
}

beforeEach(() => {
  originalStdoutTTY = process.stdout.isTTY;
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  vi.stubEnv("SSH_CONNECTION", undefined);
  vi.stubEnv("DISPLAY", ":0");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  oauth.callbackAvailable = true;
  oauth.manualInput = new AbortController();
  prompts.text.mockResolvedValue(REDIRECT_URL);
  browser.spawn.mockImplementation(() => fakeBrowserProcess());
});

afterEach(() => {
  oauth.manualInput.abort(new DOMException("test finished", "AbortError"));
  Object.defineProperty(process.stdout, "isTTY", { value: originalStdoutTTY, configurable: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  prompts.note.mockReset();
  prompts.text.mockReset();
  prompts.info.mockReset();
  prompts.warn.mockReset();
  browser.spawn.mockReset();
});

describe("runCodexLogin", () => {
  it("asks for the redirect URL right away when the sign-in callback port is taken", async () => {
    oauth.callbackAvailable = false;

    const login = settle(runCodexLogin());

    await vi.waitFor(() => expect(prompts.text).toHaveBeenCalledOnce(), { timeout: 1_000 });
    await expect(login).resolves.toMatchObject({
      ok: true,
      value: { access: `access:${REDIRECT_URL}` },
    });
    expect(noteText()).toMatch(/paste the redirect URL/i);
  });

  it("waits for the browser callback before asking to paste when the callback can arrive", async () => {
    const login = settle(runCodexLogin());

    oauth.manualInput.abort(new DOMException("browser callback arrived", "AbortError"));

    await expect(login).resolves.toEqual({ ok: false });
    expect(prompts.text).not.toHaveBeenCalled();
  });

  it("tells the user to copy the URL when the browser opener is missing", async () => {
    const opener = fakeBrowserProcess();
    browser.spawn.mockReturnValue(opener);

    const login = settle(runCodexLogin());
    const missing = Object.assign(new Error("spawn xdg-open ENOENT"), { code: "ENOENT" });

    expect(() => opener.emit("error", missing)).not.toThrow();
    expect(prompts.warn).toHaveBeenCalledWith(expect.stringMatching(/copy the URL/i));
    oauth.manualInput.abort(new DOMException("browser callback arrived", "AbortError"));
    await expect(login).resolves.toEqual({ ok: false });
  });

  it("tells the user to copy the URL when the browser cannot be started", async () => {
    browser.spawn.mockImplementation(() => {
      throw new Error("spawn EACCES");
    });

    const login = settle(runCodexLogin());

    expect(prompts.warn).toHaveBeenCalledWith(expect.stringMatching(/copy the URL/i));
    oauth.manualInput.abort(new DOMException("browser callback arrived", "AbortError"));
    await expect(login).resolves.toEqual({ ok: false });
  });
});
