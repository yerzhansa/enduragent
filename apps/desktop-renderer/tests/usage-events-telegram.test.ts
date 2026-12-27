import { describe, expect, it, vi } from "vitest";
import type {
  TelegramAllowedSenders,
  TelegramControlStatus,
  TelegramMutationResult,
  TelegramSettingsBridge,
} from "../src/settings/telegram-controller";
import { tapTelegramUsageEvents } from "../src/usage-events/telegram-tap";
import type { RendererUsageEvent } from "../src/usage-events/types";

const REMOVED = Object.freeze({
  channel: { desiredState: "disabled", state: "disabled" },
  bot: { state: "unconfigured" },
  pairing: { state: "unpaired" },
  credentialConfigured: false,
  gapWarning: { state: "clear" },
} as const satisfies TelegramControlStatus);

const SAVED = Object.freeze({
  ...REMOVED,
  bot: { state: "ready", username: "synthetic_bot" },
  credentialConfigured: true,
} as const satisfies TelegramControlStatus);

const PAIRED = Object.freeze({
  ...SAVED,
  channel: { desiredState: "enabled", state: "online" },
  pairing: { state: "paired" },
} as const satisfies TelegramControlStatus);

const OFF = Object.freeze({
  ...PAIRED,
  channel: { desiredState: "disabled", state: "disabled" },
} as const satisfies TelegramControlStatus);

function awaiting(code: string): TelegramControlStatus {
  return {
    ...SAVED,
    channel: { desiredState: "enabled", state: "online" },
    pairing: { state: "awaiting-code", code, expiresAt: "1998-07-06T12:01:00.000Z" },
  };
}

function applied(current: TelegramControlStatus): TelegramMutationResult {
  return { outcome: "applied", current };
}

const NO_SENDERS: TelegramAllowedSenders = { senders: [] };

function setup() {
  const bridge = {
    status: vi.fn(async (): Promise<TelegramControlStatus> => REMOVED),
    pasteTokenFromClipboard: vi.fn(async () => applied(SAVED)),
    enable: vi.fn(async () => applied(PAIRED)),
    disable: vi.fn(async () => applied(OFF)),
    remove: vi.fn(async () => applied(REMOVED)),
    reconcile: vi.fn(async () => applied(PAIRED)),
    removeWebhook: vi.fn(async () => applied(SAVED)),
    beginPairing: vi.fn(async () => applied(awaiting("A1B2C3"))),
    cancelPairing: vi.fn(async () => applied(SAVED)),
    acknowledgeGapWarning: vi.fn(async () => applied(PAIRED)),
    listAllowedSenders: vi.fn(async () => NO_SENDERS),
    addAllowedSender: vi.fn(async () => ({ outcome: "applied" as const, current: NO_SENDERS })),
    removeAllowedSender: vi.fn(async () => ({ outcome: "applied" as const, current: NO_SENDERS })),
  } satisfies TelegramSettingsBridge;
  const recorded: RendererUsageEvent[] = [];
  const tapped = tapTelegramUsageEvents(bridge, { record: (event) => recorded.push(event) });
  const names = (): string[] => recorded.map((event) => event.name);
  const pairings = (): string[] => names().filter((name) => name === "telegram_paired");
  return { bridge, tapped, recorded, names, pairings };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("Settings › Telegram usage events", () => {
  it("counts a saved bot token, and nothing when the paste is refused", async () => {
    const { bridge, tapped, names } = setup();
    await tapped.pasteTokenFromClipboard();
    bridge.pasteTokenFromClipboard.mockResolvedValueOnce({
      outcome: "refused",
      reason: "invalid-token",
      current: REMOVED,
    });
    await tapped.pasteTokenFromClipboard();
    await settle();
    expect(names()).toEqual(["telegram_bot_connected"]);
  });

  it("counts one pairing when a pending code turns into a paired user", async () => {
    const { bridge, tapped, names } = setup();
    await tapped.beginPairing();
    bridge.status.mockResolvedValue(awaiting("A1B2C3"));
    await tapped.status();
    bridge.status.mockResolvedValue(PAIRED);
    await tapped.status();
    await tapped.status();
    await settle();
    expect(names()).toEqual(["telegram_pairing_started", "telegram_paired"]);
  });

  it("does not count a pairing twice when a stale status for the same code arrives late", async () => {
    const { bridge, tapped, pairings } = setup();
    await tapped.beginPairing();
    bridge.status.mockResolvedValueOnce(PAIRED).mockResolvedValueOnce(awaiting("A1B2C3"));
    await tapped.status();
    await tapped.status();
    bridge.status.mockResolvedValue(PAIRED);
    await tapped.status();
    await settle();
    expect(pairings()).toEqual(["telegram_paired"]);

    bridge.beginPairing.mockResolvedValueOnce(applied(awaiting("D4E5F6")));
    await tapped.beginPairing();
    await tapped.status();
    await settle();
    expect(pairings()).toEqual(["telegram_paired", "telegram_paired"]);
  });

  it("does not count a bot that was already paired when Settings opened", async () => {
    const { bridge, tapped, pairings } = setup();
    bridge.status.mockResolvedValue(PAIRED);
    await tapped.status();
    await tapped.enable();
    await settle();
    expect(pairings()).toEqual([]);
  });

  it("does not count a cancelled or expired code", async () => {
    const { bridge, tapped, pairings } = setup();
    await tapped.beginPairing();
    await tapped.cancelPairing();
    await tapped.beginPairing();
    bridge.status.mockResolvedValue({ ...SAVED, pairing: { state: "expired" } });
    await tapped.status();
    bridge.status.mockResolvedValue(PAIRED);
    await tapped.status();
    await settle();
    expect(pairings()).toEqual([]);
  });

  it("counts Remove as a disconnect, and the on/off switch only as a switch", async () => {
    const { bridge, tapped, names } = setup();
    await tapped.disable();
    await tapped.enable();
    bridge.remove.mockResolvedValueOnce({
      outcome: "uncertain",
      reason: "control-uncertain",
      current: PAIRED,
    });
    await tapped.remove();
    await tapped.remove();
    await settle();
    expect(names()).toEqual(["telegram_switched", "telegram_switched", "telegram_disconnected"]);
  });

  it("hands every result and failure back unchanged", async () => {
    const { bridge, tapped, recorded } = setup();
    await expect(tapped.status()).resolves.toBe(REMOVED);
    const result = applied(SAVED);
    bridge.pasteTokenFromClipboard.mockResolvedValueOnce(result);
    await expect(tapped.pasteTokenFromClipboard()).resolves.toBe(result);
    const failure = new Error("bridge closed");
    bridge.remove.mockRejectedValueOnce(failure);
    await expect(tapped.remove()).rejects.toBe(failure);
    await expect(tapped.addAllowedSender(101)).resolves.toEqual({
      outcome: "applied",
      current: NO_SENDERS,
    });
    expect(bridge.addAllowedSender).toHaveBeenCalledWith(101);
    await settle();
    expect(JSON.stringify(recorded)).not.toContain("synthetic_bot");
    expect(recorded).toEqual([
      { name: "telegram_bot_connected" },
      { name: "telegram_user_changed", properties: { change: "added" } },
    ]);
    expect(JSON.stringify(recorded)).not.toContain("101");
  });
});
