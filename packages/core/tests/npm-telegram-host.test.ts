import { createNpmCoachLanguage } from "../src/language-preference.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultPairingState, saveAllowedSenders } from "../src/channels/allowed-senders.js";
import type { UpdateNotice } from "../src/updater.js";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";

let dataDir: string;
let managed = false;
const install = vi.fn();
const getKnownTelegramChatIds = vi.fn((): string[] => []);
const readUpdateNotice = vi.fn((): UpdateNotice | null => null);
const recordUpdateNotice = vi.fn();
const checkForUpdate = vi.fn(async () => ({
  current: "2026.8.1",
  latest: "2026.8.2",
  updateAvailable: true,
}));
const checkForUpdateWithDailyTelemetry = vi.fn(async () => ({
  current: "2026.8.1",
  latest: "2026.8.2",
  updateAvailable: true,
}));

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "npm-telegram-host-"));
  managed = false;
  install.mockReset();
  getKnownTelegramChatIds.mockReset();
  getKnownTelegramChatIds.mockReturnValue([]);
  readUpdateNotice.mockReset();
  readUpdateNotice.mockReturnValue(null);
  recordUpdateNotice.mockReset();
  checkForUpdate.mockClear();
  checkForUpdateWithDailyTelemetry.mockClear();
  vi.resetModules();
  vi.doMock("../src/updater.js", async () => {
    const actual = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
    return {
      ...actual,
      checkForUpdate,
      checkForUpdateWithDailyTelemetry,
      getCurrentVersion: vi.fn(() => "2026.8.1"),
      getKnownTelegramChatIds,
      isManagedDeploy: vi.fn(() => managed),
      readUpdateNotice,
      recordUpdateNotice,
      selfUpdate: install,
    };
  });
  vi.doMock("../src/release-notes.js", () => ({
    buildWhatsNewMessage: vi.fn(async () => "release notes"),
  }));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock("../src/updater.js");
  vi.doUnmock("../src/release-notes.js");
});

describe("createNpmTelegramHost", () => {
  it("omits operations and raw diagnostics when no Reference runtime is supplied", async () => {
    const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
    const language = createNpmCoachLanguage(dataDir);
    const host = createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language,
      binary: cyclingBinary,
      confirmations: {
        peek: () => undefined,
        confirm: async () => ({ status: "none" as const }),
        cancel: () => "none" as const,
        clear: () => {},
      },
      dataDir,
    });

    expect(host.language).toBe(language);
    expect(host.operations).toBeUndefined();
    expect(host.diagnostics).toBeUndefined();
  });

  it("projects confirmations, sync, diagnostics, and primary-operator authorization", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73", "74"],
      primaryOperator: "73",
    }));
    const confirmations = {
      peek: vi.fn(() => ({ nonce: "n", summary: "Save plan" })),
      confirm: vi.fn(async () => ({ status: "expired" as const })),
      cancel: vi.fn(() => "canceled" as const),
      clear: vi.fn(),
    };
    const reference = {
      loadLatest: vi.fn(() => null),
      runSync: vi.fn(async () => ({ kind: "skipped" as const, reason: "cooldown" as const })),
      maybeRefreshIfStale: vi.fn(async () => ({ kind: "fresh" as const })),
    };
    const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
    const host = createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
      confirmations,
      dataDir,
      reference,
    });

    await expect(host.confirmations.peek({ chatId: "telegram:73" })).resolves.toEqual({
      nonce: "n",
      summary: "Save plan",
    });
    await expect(
      host.confirmations.confirm({ chatId: "telegram:73", nonce: "n" }),
    ).resolves.toEqual({ status: "expired" });
    await expect(host.confirmations.cancel({ chatId: "telegram:73", nonce: "n" })).resolves.toBe(
      "canceled",
    );
    expect(confirmations.peek).toHaveBeenCalledWith("telegram:73", undefined);
    expect(confirmations.confirm).toHaveBeenCalledWith("telegram:73", "n", undefined);
    expect(confirmations.cancel).toHaveBeenCalledWith("telegram:73", "n");

    await expect(host.operations?.resolveTurnContext()).resolves.toEqual({
      resolvedCs: null,
      referenceProvenance: undefined,
    });
    await expect(host.operations?.sync({ chatId: "telegram:73" })).resolves.toEqual({
      text: expect.stringContaining("Just synced"),
    });
    expect(reference.runSync).toHaveBeenCalledWith({ chatId: "telegram:73" });
    await expect(host.diagnostics?.rawSnapshot({})).resolves.toMatchObject({ kind: "chunks" });
    await expect(host.authorization.isPrimaryOperator({ senderId: "73" })).resolves.toBe(true);
    await expect(host.authorization.isPrimaryOperator({ senderId: "74" })).resolves.toBe(false);
  });

  it("re-reads the allowlist for each sender check and fails closed on unknown senders", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73", "74"],
      primaryOperator: "73",
    }));
    const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
    const host = createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
      confirmations: {
        peek: () => undefined,
        confirm: async () => ({ status: "none" as const }),
        cancel: () => "none" as const,
        clear: () => {},
      },
      dataDir,
    });

    await expect(host.authorization.isAllowedSender({ senderId: "74" })).resolves.toBe(true);
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73"],
      primaryOperator: "73",
    }));
    await expect(host.authorization.isAllowedSender({ senderId: "74" })).resolves.toBe(false);
    await expect(host.authorization.isAllowedSender({ senderId: "75" })).resolves.toBe(false);
  });

  it("allows the environment operator and open policy when no allowlist file exists", async () => {
    vi.stubEnv("CYCLING_COACH_OPERATOR_ID", "73");
    vi.stubEnv("CYCLING_COACH_DM_POLICY", "");
    const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
    const host = createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
      confirmations: {
        peek: () => undefined,
        confirm: async () => ({ status: "none" as const }),
        cancel: () => "none" as const,
        clear: () => {},
      },
      dataDir,
    });

    await expect(host.authorization.isAllowedSender({ senderId: "73" })).resolves.toBe(true);
    await expect(host.authorization.isAllowedSender({ senderId: "74" })).resolves.toBe(false);
    vi.stubEnv("CYCLING_COACH_DM_POLICY", "open");
    await expect(host.authorization.isAllowedSender({ senderId: "74" })).resolves.toBe(true);
  });

  it("exposes npm install only under npm self-update policy", async () => {
    const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
    const shutdown = vi.fn(async () => undefined);
    const host = createNpmTelegramHost({
      shutdown,
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
      confirmations: {
        peek: () => undefined,
        confirm: async () => ({ status: "none" as const }),
        cancel: () => "none" as const,
        clear: () => {},
      },
      dataDir,
    });

    expect(host.release.updatePolicy).toBe("npm-self-update");
    if (host.release.updatePolicy !== "npm-self-update") throw new Error("expected npm policy");
    await expect(host.release.version()).resolves.toBe("Cycling Coach v2026.8.1");
    await expect(host.release.whatsNew()).resolves.toEqual({
      kind: "available",
      text: "release notes",
    });
    await expect(host.release.check()).resolves.toMatchObject({ latest: "2026.8.2" });
    await host.release.install("2026.8.2");
    expect(install).toHaveBeenCalledWith("cycling-coach", "2026.8.2");
    expect(shutdown).not.toHaveBeenCalled();
    await host.release.shutdown();
    expect(shutdown).toHaveBeenCalledTimes(1);
    expect(checkForUpdate).toHaveBeenCalledTimes(2);
    expect(checkForUpdateWithDailyTelemetry).not.toHaveBeenCalled();
  });

  it("makes managed deployment policy structurally incapable of installing", async () => {
    managed = true;
    const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
    const host = createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
      confirmations: {
        peek: () => undefined,
        confirm: async () => ({ status: "none" as const }),
        cancel: () => "none" as const,
        clear: () => {},
      },
      dataDir,
    });

    expect(host.release.updatePolicy).toBe("managed-deploy");
    expect("install" in host.release).toBe(false);
    if (host.release.updatePolicy === "npm-self-update") throw new Error("unexpected npm policy");
    const notice = await host.release.updateNotice();
    const book = await host.language.phrasebookFor({});
    expect(typeof notice === "string" ? notice : book.say(notice)).toContain("container image");
  });

  it("records only the chats that received the notice when one destination fails", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73", "74"],
      primaryOperator: "73",
    }));
    getKnownTelegramChatIds.mockReturnValue(["73", "74"]);
    const sendMessage = vi.fn(async (chatId: string) => {
      if (chatId === "73") throw new Error("destination unavailable");
    });
    const { notifyNpmTelegramUpdate } = await import("../src/channels/npm-telegram-host.js");

    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      createNpmCoachLanguage(dataDir),
    );

    expect(checkForUpdateWithDailyTelemetry).toHaveBeenCalledWith("cycling-coach", dataDir);
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(sendMessage.mock.calls.map(([chatId]) => chatId)).toEqual(["73", "74"]);
    expect(recordUpdateNotice).toHaveBeenCalledOnce();
    expect(recordUpdateNotice).toHaveBeenCalledWith(dataDir, {
      version: "2026.8.2",
      notifiedChatIds: ["74"],
    });
  });

  it("records no chat when every configured destination fails", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73", "74"],
      primaryOperator: "73",
    }));
    getKnownTelegramChatIds.mockReturnValue(["73", "74"]);
    const sendMessage = vi.fn(async () => {
      throw new Error("destination unavailable");
    });
    const { notifyNpmTelegramUpdate } = await import("../src/channels/npm-telegram-host.js");

    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      createNpmCoachLanguage(dataDir),
    );

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(recordUpdateNotice).not.toHaveBeenCalled();
  });
});
