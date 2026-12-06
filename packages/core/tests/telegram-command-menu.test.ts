import { createPhrasebook } from "@enduragent/i18n/messages";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as yieldEventLoop } from "node:timers/promises";
import { msg, telegramRegistrationCodes } from "@enduragent/i18n";
import type { Api } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerTelegramCommandMenus,
  registerTelegramChatCommandMenu,
} from "../src/channels/telegram-command-menu.js";

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "telegram-command-menu-"));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe("Telegram command menu registration", () => {
  it("waits for every locale to settle before reporting a registration failure", async () => {
    const failure = new Error("registration failed");
    let finish!: (value: true) => void;
    const pending = new Promise<true>((resolve) => {
      finish = resolve;
    });
    const setMyCommands = vi.fn<Api["setMyCommands"]>(async (_commands, options) => {
      if (options === undefined) throw failure;
      return pending;
    });
    let settled = false;
    const registration = registerTelegramCommandMenus({
      api: { setMyCommands },
      dataDir,
      token: "123:TEST",
      syncEnabled: true,
      updateDescription: msg("telegram.menu.update"),
    }).catch((error: unknown) => {
      settled = true;
      return error;
    });

    try {
      await vi.waitFor(() =>
        expect(setMyCommands).toHaveBeenCalledTimes(telegramRegistrationCodes().length + 1),
      );
      await yieldEventLoop();
      expect(settled).toBe(false);
    } finally {
      finish(true);
      await expect(registration).resolves.toBe(failure);
    }
  });

  it("registers English and every distinct registry code, then skips an unchanged restart", async () => {
    const setMyCommands = vi.fn<Api["setMyCommands"]>(async () => true);
    const input = {
      api: { setMyCommands },
      dataDir,
      token: "123:TEST",
      syncEnabled: true,
      updateDescription: msg("telegram.menu.update"),
    };
    await registerTelegramCommandMenus(input);
    expect(setMyCommands).toHaveBeenCalledTimes(telegramRegistrationCodes().length + 1);
    expect(setMyCommands.mock.calls.map(([, options]) => options?.language_code).sort()).toEqual(
      [undefined, ...telegramRegistrationCodes().map(({ code }) => code)].sort(),
    );
    expect(
      setMyCommands.mock.calls.find(([, options]) => options === undefined)?.[0],
    ).toContainEqual({
      command: "language",
      description: "Choose your language",
    });
    setMyCommands.mockClear();
    await registerTelegramCommandMenus(input);
    expect(setMyCommands).not.toHaveBeenCalled();
    await registerTelegramCommandMenus({ ...input, syncEnabled: false });
    expect(setMyCommands).toHaveBeenCalledTimes(telegramRegistrationCodes().length + 1);
  });
  it("hash-gates a chat preference and removes its override for Automatic", async () => {
    const setMyCommands = vi.fn<Api["setMyCommands"]>(async () => true);
    const deleteMyCommands = vi.fn<Api["deleteMyCommands"]>(async () => true);
    const input = {
      api: { setMyCommands, deleteMyCommands },
      dataDir,
      token: "123:TEST",
      chatId: 77,
      book: await createPhrasebook({ tag: "it", locale: "it-IT" }),
      automatic: false,
      syncEnabled: true,
      updateDescription: msg("telegram.menu.update"),
    };
    await registerTelegramChatCommandMenu(input);
    await registerTelegramChatCommandMenu(input);
    expect(setMyCommands).toHaveBeenCalledOnce();
    expect(setMyCommands).toHaveBeenCalledWith(expect.any(Array), {
      scope: { type: "chat", chat_id: 77 },
    });
    await registerTelegramChatCommandMenu({ ...input, automatic: true });
    await registerTelegramChatCommandMenu({ ...input, automatic: true });
    expect(deleteMyCommands).toHaveBeenCalledExactlyOnceWith({
      scope: { type: "chat", chat_id: 77 },
    });
  });

  it("removes a chat override for Automatic even when no local record of it exists", async () => {
    const setMyCommands = vi.fn<Api["setMyCommands"]>(async () => true);
    const deleteMyCommands = vi.fn<Api["deleteMyCommands"]>(async () => true);
    const input = {
      api: { setMyCommands, deleteMyCommands },
      dataDir,
      token: "123:TEST",
      chatId: 77,
      book: await createPhrasebook({ tag: "it", locale: "it-IT" }),
      automatic: true,
      syncEnabled: true,
      updateDescription: msg("telegram.menu.update"),
    };
    await registerTelegramChatCommandMenu(input);
    await registerTelegramChatCommandMenu(input);
    expect(setMyCommands).not.toHaveBeenCalled();
    expect(deleteMyCommands).toHaveBeenCalledExactlyOnceWith({
      scope: { type: "chat", chat_id: 77 },
    });
  });

  it("reports an unreadable chat menu record instead of registering over it", async () => {
    const setMyCommands = vi.fn<Api["setMyCommands"]>(async () => true);
    const deleteMyCommands = vi.fn<Api["deleteMyCommands"]>(async () => true);
    const tokenHash = createHash("sha256").update("123:TEST").digest("hex");
    mkdirSync(join(dataDir, "telegram-command-menus", tokenHash, "chat-77.sha256"), {
      recursive: true,
    });
    await expect(
      registerTelegramChatCommandMenu({
        api: { setMyCommands, deleteMyCommands },
        dataDir,
        token: "123:TEST",
        chatId: 77,
        book: await createPhrasebook({ tag: "it", locale: "it-IT" }),
        automatic: false,
        syncEnabled: true,
        updateDescription: msg("telegram.menu.update"),
      }),
    ).rejects.toMatchObject({ code: "EISDIR" });
    expect(setMyCommands).not.toHaveBeenCalled();
    expect(deleteMyCommands).not.toHaveBeenCalled();
  });
});
