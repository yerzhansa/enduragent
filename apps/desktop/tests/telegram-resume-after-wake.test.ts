import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AthleteHomeIdentitySchema,
  TelegramBotUsernameSchema,
  type TelegramControlSnapshot,
} from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_TELEGRAM_STATUS_CHANNEL } from "../src/main/constants.js";
import {
  createCredentialEnvelopeMutationLock,
  createCredentialMutationLock,
} from "../src/main/credential-envelope-lock.js";
import {
  createTelegramControlCoordinator,
  type TelegramDaemonBinding,
} from "../src/main/telegram-control.js";
import type { TelegramCredentialVault } from "../src/main/telegram-credential-vault.js";
import { installDesktopTelegramIpc } from "../src/main/telegram-ipc.js";
import {
  createDesktopTelegramPowerLifecycle,
  type TelegramPowerMonitorPort,
} from "../src/main/telegram-power.js";
import { createTelegramSecureStorageDiagnostics } from "../src/main/telegram-secure-storage-diagnostics.js";

const scratch: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(scratch.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const USERNAME = TelegramBotUsernameSchema.parse("synthetic_coach_bot");

async function setup() {
  const base = await mkdtemp(join(tmpdir(), "telegram-resume-after-wake-"));
  scratch.push(base);
  const athleteHome = AthleteHomeIdentitySchema.parse(join(base, "athlete"));
  let channel: TelegramControlSnapshot["channel"] = { desiredState: "enabled", state: "online" };
  const current = (): TelegramControlSnapshot => ({
    channel,
    bot: { state: "ready", username: USERNAME },
    pairing: { state: "paired" },
  });
  let failNextResume = false;
  const calls: string[] = [];
  const unexpected = async (): Promise<never> => {
    throw new Error("unexpected daemon call");
  };
  const binding = {
    generation: 1,
    athleteHome,
    supervision: "app-supervised",
    suspendTelegramPolling: vi.fn(async () => {
      calls.push("suspend");
      channel = { desiredState: "enabled", state: "suspended" };
      return current();
    }),
    resumeTelegramPolling: vi.fn(async () => {
      calls.push("resume");
      if (failNextResume) {
        failNextResume = false;
        throw new Error("connect ECONNREFUSED");
      }
      channel = { desiredState: "enabled", state: "online" };
      return current();
    }),
    getTelegramStatus: vi.fn(async () => current()),
    reconcileTelegram: vi.fn(async () => current()),
    configureTelegram: unexpected,
    enableTelegram: unexpected,
    disableTelegram: unexpected,
    drainTelegram: unexpected,
    replaceTelegram: unexpected,
    resetTelegramAccess: unexpected,
    inspectTelegramCredential: unexpected,
    deleteTelegramWebhook: unexpected,
    forgetTelegramCredential: unexpected,
    beginTelegramPairing: unexpected,
    cancelTelegramPairing: unexpected,
    listTelegramAllowedSenders: unexpected,
    addTelegramAllowedSender: unexpected,
    removeTelegramAllowedSender: unexpected,
  } as unknown as TelegramDaemonBinding;
  const vault = {
    profileStatus: vi.fn(async () => ({
      state: "configured" as const,
      profileId: "00000000-0000-4000-8000-000000000009",
      bot: { id: 10009, username: USERNAME },
    })),
    desiredState: vi.fn(async () => ({ state: "configured" as const, enabled: true })),
  } as unknown as TelegramCredentialVault;
  const diagnostics: string[] = [];
  const coordinator = createTelegramControlCoordinator({
    selectedAthleteHome: () => athleteHome,
    vault,
    daemon: { current: () => binding },
    observeSecureStorageFailure: createTelegramSecureStorageDiagnostics((message) =>
      diagnostics.push(message),
    ),
    serializeCredentialMutation: createCredentialMutationLock(),
  });
  const powerMonitor = new EventEmitter() as EventEmitter & TelegramPowerMonitorPort;
  let clock = Date.parse("1998-08-01T22:00:00.000Z");
  const power = createDesktopTelegramPowerLifecycle({
    root: join(base, "telegram"),
    athleteHome,
    powerMonitor,
    controller: coordinator,
    serializeEnvelopeMutation: createCredentialEnvelopeMutationLock(),
    reportFailure: (failure) => diagnostics.push(`desktop-telegram-power-failure ${failure}`),
    now: () => clock,
  });
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const disposeIpc = installDesktopTelegramIpc({
    ipcMain: {
      handle: (name, handler) => handlers.set(name, handler as never),
      removeHandler: () => undefined,
    },
    clipboard: { readText: async () => "", clear: () => undefined },
    coordinator,
    vault,
    power,
    isTrusted: () => true,
  });
  const settingsStatus = async () =>
    (await handlers.get(DESKTOP_TELEGRAM_STATUS_CHANNEL)!({ sender: {}, senderFrame: {} })) as {
      channel: { state: string };
    };
  return {
    binding,
    calls,
    coordinator,
    diagnostics,
    disposeIpc,
    power,
    powerMonitor,
    settingsStatus,
    advanceClock: (ms: number) => {
      clock += ms;
    },
    failNextResume: () => {
      failNextResume = true;
    },
  };
}

describe("Telegram after the computer wakes", () => {
  it("resumes polling after the first resume on wake failed", async () => {
    const test = await setup();
    await test.power.start();

    test.powerMonitor.emit("suspend");
    await test.power.warning();
    expect(test.calls).toEqual(["suspend"]);

    test.failNextResume();
    test.advanceClock(8 * 60 * 60 * 1000);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    test.powerMonitor.emit("resume");
    await vi.waitFor(() => expect(test.calls.filter((call) => call === "resume")).toHaveLength(1), {
      interval: 5,
    });

    for (let minute = 0; minute < 10; minute += 1) {
      await vi.advanceTimersByTimeAsync(60_000);
      await test.power.warning();
    }
    vi.useRealTimers();
    const settings = await test.settingsStatus();

    expect({
      resumeCalls: test.calls.filter((call) => call === "resume").length,
      settingsChannelState: settings.channel.state,
    }).toEqual({ resumeCalls: 2, settingsChannelState: "online" });
    expect(test.diagnostics).toContain("desktop-telegram-power-failure resume-polling");
    await test.disposeIpc();
    await test.power.close();
    await test.coordinator.close();
  });

  it("shows Telegram online in Settings when the first resume on wake works", async () => {
    const test = await setup();
    await test.power.start();
    test.powerMonitor.emit("suspend");
    await test.power.warning();
    test.advanceClock(8 * 60 * 60 * 1000);
    test.powerMonitor.emit("resume");
    await test.power.warning();
    const settings = await test.settingsStatus();
    expect(settings.channel.state).toBe("online");
    expect(test.calls.filter((call) => call === "resume")).toHaveLength(1);
    await test.disposeIpc();
    await test.power.close();
    await test.coordinator.close();
  });
});
