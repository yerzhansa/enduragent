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

function powerMonitorStub(): EventEmitter & TelegramPowerMonitorPort {
  return new EventEmitter() as EventEmitter & TelegramPowerMonitorPort;
}

function controller() {
  return {
    stopPolling: vi.fn<() => Promise<unknown>>(async () => undefined),
    resumePolling: vi.fn<() => Promise<unknown>>(async () => undefined),
    status: vi.fn<() => Promise<unknown>>(async () => undefined),
  };
}

describe("Telegram power lifecycle after a failed resume on wake", () => {
  const MINUTE_MS = 60_000;

  async function wakeWithFailingResume(telegram: ReturnType<typeof controller>) {
    const base = await mkdtemp(join(tmpdir(), "telegram-resume-after-wake-"));
    scratch.push(base);
    const files = {
      root: join(base, "telegram"),
      athleteHome: AthleteHomeIdentitySchema.parse(join(base, "athlete")),
    };
    const powerMonitor = powerMonitorStub();
    let id = 0;
    const failures: string[] = [];
    const lifecycle = createDesktopTelegramPowerLifecycle({
      ...files,
      powerMonitor,
      controller: telegram,
      now: () => Date.parse("1998-08-01T06:00:00.000Z"),
      createId: () => `state-${++id}`,
      reportFailure: (failure) => failures.push(failure),
    });
    await lifecycle.start();
    powerMonitor.emit("suspend");
    await lifecycle.warning();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    powerMonitor.emit("resume");
    await lifecycle.warning();
    return { lifecycle, powerMonitor, failures };
  }

  async function advance(lifecycle: { warning(): Promise<unknown> }, ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    await lifecycle.warning();
  }

  it("retries a failed resume, waiting twice as long each time up to a minute, until it works", async () => {
    const telegram = controller();
    telegram.resumePolling.mockRejectedValue(new Error("synthetic coach socket refused"));
    const { lifecycle, failures } = await wakeWithFailingResume(telegram);
    expect(telegram.resumePolling).toHaveBeenCalledOnce();

    for (const delayMs of [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]) {
      const attempts = telegram.resumePolling.mock.calls.length;
      await advance(lifecycle, delayMs - 1);
      expect(telegram.resumePolling).toHaveBeenCalledTimes(attempts);
      await advance(lifecycle, 1);
      expect(telegram.resumePolling).toHaveBeenCalledTimes(attempts + 1);
    }
    expect(failures.filter((failure) => failure === "resume-polling")).toHaveLength(9);

    telegram.resumePolling.mockResolvedValue({
      channel: { desiredState: "enabled", state: "online" },
    });
    await advance(lifecycle, MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledTimes(10);
    await advance(lifecycle, 10 * MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledTimes(10);
    await lifecycle.close();
    expect(telegram.resumePolling).toHaveBeenCalledTimes(10);
  });

  it("retries a resume that the desktop could not deliver to the coach", async () => {
    const telegram = controller();
    telegram.resumePolling.mockResolvedValueOnce({
      channel: { desiredState: "enabled", state: "failed", errorCode: "telegram-control-failed" },
    });
    const { lifecycle } = await wakeWithFailingResume(telegram);

    await advance(lifecycle, 10 * MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
    await lifecycle.close();
  });

  it("does not retry when the coach answers the resume with its own start failure", async () => {
    const telegram = controller();
    telegram.resumePolling.mockResolvedValueOnce({
      channel: { desiredState: "enabled", state: "failed", errorCode: "telegram-start-failed" },
    });
    const { lifecycle } = await wakeWithFailingResume(telegram);

    await advance(lifecycle, 10 * MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledOnce();
    await lifecycle.close();
    expect(telegram.resumePolling).toHaveBeenCalledOnce();
  });

  it("stops retrying once a resume finds Telegram turned off", async () => {
    const telegram = controller();
    telegram.resumePolling
      .mockRejectedValueOnce(new Error("synthetic coach socket refused"))
      .mockResolvedValue({ channel: { desiredState: "disabled", state: "disabled" } });
    const { lifecycle } = await wakeWithFailingResume(telegram);

    await advance(lifecycle, 10 * MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
    await lifecycle.close();
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
  });

  it("stops retrying when the computer sleeps again and resumes on the next wake", async () => {
    const telegram = controller();
    telegram.resumePolling.mockRejectedValueOnce(new Error("synthetic coach socket refused"));
    const { lifecycle, powerMonitor } = await wakeWithFailingResume(telegram);

    powerMonitor.emit("suspend");
    await advance(lifecycle, 10 * MINUTE_MS);
    expect(telegram.stopPolling).toHaveBeenCalledTimes(3);
    expect(telegram.resumePolling).toHaveBeenCalledOnce();

    powerMonitor.emit("resume");
    await lifecycle.warning();
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
    await advance(lifecycle, 10 * MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
    await lifecycle.close();
  });

  it("stops retrying when closed, after one last resume", async () => {
    const telegram = controller();
    telegram.resumePolling.mockRejectedValue(new Error("synthetic coach socket refused"));
    const { lifecycle } = await wakeWithFailingResume(telegram);

    await lifecycle.close();
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(telegram.resumePolling).toHaveBeenCalledTimes(2);
  });
});
