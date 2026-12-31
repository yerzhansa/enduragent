import { describe, expect, it, vi } from "vitest";
import {
  DESKTOP_UPDATE_DOWNLOAD_CHANNEL,
  DESKTOP_UPDATE_RESTART_CHANNEL,
} from "../src/main/constants.js";
import { followDesktopUpdateUsage } from "../src/main/update-usage.js";
import type { DesktopUpdateController } from "../src/main/update-state-machine.js";
import { installDesktopUpdateIpc } from "../src/main/update-ipc.js";
import { createUpdateBridge } from "../src/preload/update-bridge.js";
import { parseUpdateState } from "../src/preload/update-state.js";
import { openStoreApp, toAvailable } from "./helpers/fake-store-updates.js";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const TRUSTED = { sender: "the app", senderFrame: "its main frame" };

function install(controller: DesktopUpdateController) {
  const handlers = new Map<string, Handler>();
  const dispose = installDesktopUpdateIpc({
    ipcMain: {
      handle: (channel, handler) => void handlers.set(channel, handler as Handler),
      removeHandler: (channel) => void handlers.delete(channel),
    },
    currentWindow: () => undefined,
    isTrusted: (event) => (event as unknown) === TRUSTED,
    controller,
  });
  const send = async (channel: string, event: unknown, ...args: unknown[]): Promise<unknown> => {
    const handler = handlers.get(channel);
    if (handler === undefined) throw new Error(`no handler for ${channel}`);
    return structuredClone(await handler(event, ...args));
  };
  return { handlers, dispose, send };
}

function macController(): DesktopUpdateController {
  return {
    state: vi.fn(() => ({ status: "downloaded" as const, version: "0.19.0" })),
    start: vi.fn(async () => undefined),
    check: vi.fn(async () => ({ status: "current" as const })),
    restart: vi.fn(() => ({ status: "installing" as const, version: "0.19.0" })),
    subscribe: () => () => undefined,
    isInstallRequested: () => false,
    completeInstallAfterDrain: vi.fn(() => "not-requested" as const),
    close: vi.fn(),
  };
}

describe("the message that asks for a download", () => {
  it("goes from the window to the Store controller, and the new state comes back", async () => {
    const subject = openStoreApp();
    await toAvailable(subject);
    const { controller } = followDesktopUpdateUsage({
      controller: subject.controller,
      record: () => undefined,
      expectUpdate: () => undefined,
      installsOnQuit: false,
    });
    const main = install(controller);
    const invoke = vi.fn((channel: string, ...args: unknown[]) =>
      main.send(channel, TRUSTED, ...args),
    );
    const bridge = createUpdateBridge({ invoke }, parseUpdateState);
    const asked = subject.fake.count("list");
    await expect(bridge.downloadUpdate()).resolves.toEqual({ status: "asking-store" });
    expect(invoke.mock.calls).toEqual([["desktop:update:download"]]);
    expect(subject.fake.count("list")).toBe(asked + 1);
  });

  it("changes nothing on a Mac, and answers with the state", async () => {
    const controller = macController();
    const main = install(controller);
    await expect(main.send(DESKTOP_UPDATE_DOWNLOAD_CHANNEL, TRUSTED)).resolves.toEqual({
      status: "downloaded",
      version: "0.19.0",
    });
    expect(controller.check).not.toHaveBeenCalled();
    expect(controller.restart).not.toHaveBeenCalled();
    expect(controller.start).not.toHaveBeenCalled();
    expect(controller.completeInstallAfterDrain).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown sender", { ...TRUSTED }, []],
    ["an argument", TRUSTED, ["yes"]],
    ["an argument without a value", TRUSTED, [undefined]],
  ])("is refused with %s, as the message to restart is", async (_name, event, args) => {
    const subject = openStoreApp();
    await toAvailable(subject);
    const main = install(subject.controller);
    const asked = subject.fake.names().length;
    for (const channel of [DESKTOP_UPDATE_DOWNLOAD_CHANNEL, DESKTOP_UPDATE_RESTART_CHANNEL]) {
      await expect(main.send(channel, event, ...args)).rejects.toThrow("desktop update request");
    }
    expect(subject.fake.names()).toHaveLength(asked);
    expect(subject.controller.state()).toEqual({ status: "available" });
  });

  it("has no handler any more after the shutdown", () => {
    const main = install(macController());
    expect(main.handlers.has(DESKTOP_UPDATE_DOWNLOAD_CHANNEL)).toBe(true);
    main.dispose();
    expect(main.handlers.size).toBe(0);
  });
});
