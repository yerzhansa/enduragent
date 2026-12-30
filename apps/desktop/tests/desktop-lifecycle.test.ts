import { initializeDesktopLanguage } from "../src/main/language.js";
import { describe, expect, it, vi } from "vitest";
import { DESKTOP_APP_USER_MODEL_ID } from "../src/main/constants.js";
import {
  bindDesktopAppUserModelId,
  createDesktopActivationRelay,
  DesktopIdentityBindingError,
} from "../src/main/desktop-lifecycle.js";

await initializeDesktopLanguage();

describe("desktop platform lifecycle", () => {
  it("binds the frozen AppUserModelID only on Windows", () => {
    const setAppUserModelId = vi.fn();

    bindDesktopAppUserModelId({ setAppUserModelId } as never, "win32");

    expect(setAppUserModelId).toHaveBeenCalledOnce();
    expect(setAppUserModelId).toHaveBeenCalledWith(DESKTOP_APP_USER_MODEL_ID);

    setAppUserModelId.mockClear();
    bindDesktopAppUserModelId({ setAppUserModelId } as never, "darwin");
    expect(setAppUserModelId).not.toHaveBeenCalled();
  });

  it("keeps the Store package's own AppUserModelID", () => {
    const setAppUserModelId = vi.fn();

    bindDesktopAppUserModelId({ setAppUserModelId } as never, "win32", true);
    Object.defineProperty(process, "windowsStore", { value: true, configurable: true });
    try {
      bindDesktopAppUserModelId({ setAppUserModelId } as never, "win32");
    } finally {
      Reflect.deleteProperty(process, "windowsStore");
    }

    expect(setAppUserModelId).not.toHaveBeenCalled();
  });

  it("fails closed when Windows rejects the AppUserModelID", () => {
    const sensitiveDetail = String.raw`C:\Users\Private Athlete\identity failure`;
    let failure: unknown;
    try {
      bindDesktopAppUserModelId(
        {
          setAppUserModelId() {
            throw new TypeError(sensitiveDetail);
          },
        },
        "win32",
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(DesktopIdentityBindingError);
    expect(failure).toMatchObject({
      name: "DesktopIdentityBindingError",
      message: "Windows desktop identity binding failed",
      stage: "set-app-user-model-id",
    });
    expect(failure).not.toHaveProperty("cause");
    expect(JSON.stringify(failure)).not.toContain(sensitiveDetail);
  });

  it("coalesces early Windows activation and presents every later second launch", async () => {
    const first = { showMainWindow: vi.fn(async () => {}) };
    const second = { showMainWindow: vi.fn(async () => {}) };
    const relay = createDesktopActivationRelay("win32");

    relay.request();
    relay.request();
    await relay.bind(first);
    expect(first.showMainWindow).toHaveBeenCalledOnce();

    relay.request();
    expect(first.showMainWindow).toHaveBeenCalledTimes(2);

    relay.unbind(first);
    relay.request();
    await relay.bind(second);
    expect(second.showMainWindow).toHaveBeenCalledOnce();
  });

  it("preserves the macOS no-target activation behavior", async () => {
    const target = { showMainWindow: vi.fn(async () => {}) };
    const relay = createDesktopActivationRelay("darwin");

    relay.request();
    await relay.bind(target);
    expect(target.showMainWindow).not.toHaveBeenCalled();

    relay.request();
    expect(target.showMainWindow).toHaveBeenCalledOnce();
  });
});
