import type {
  TelegramAllowedSendersMutationResult,
  TelegramControlStatus,
  TelegramMutationResult,
  TelegramSettingsBridge,
} from "../settings/telegram-controller";
import type { UsageEventRecorder } from "./types";

export function telegramNeedsAttention(status: TelegramControlStatus): boolean {
  const channel = status.channel.state;
  if (
    channel === "conflict" ||
    channel === "transfer-required" ||
    channel === "invalid-token" ||
    channel === "failed" ||
    channel === "offline-retrying"
  ) {
    return true;
  }
  const botKnown = status.bot.state !== "unconfigured";
  if (status.credentialConfigured) return !botKnown;
  return botKnown || (channel !== "disabled" && channel !== "waiting-for-credential");
}

export function tapTelegramUsageEvents(
  bridge: TelegramSettingsBridge,
  recorder: UsageEventRecorder,
): TelegramSettingsBridge {
  let awaitingCode: string | null = null;
  let countedCode: string | null = null;

  const seen = (current: TelegramControlStatus): void => {
    const pairing = current.pairing;
    if (pairing.state === "awaiting-code") {
      awaitingCode = pairing.code;
      return;
    }
    if (pairing.state === "paired" && awaitingCode !== null && awaitingCode !== countedCode) {
      countedCode = awaitingCode;
      recorder.record({ name: "telegram_paired" });
    }
    awaitingCode = null;
  };

  const observe = async <Result>(
    response: Promise<Result>,
    settled: (result: Result) => void,
  ): Promise<Result> => {
    const result = await response;
    settled(result);
    return result;
  };

  const mutation =
    (
      run: () => Promise<TelegramMutationResult>,
      applied?: (current: TelegramControlStatus) => void,
    ) =>
    () =>
      observe(run(), (result) => {
        seen(result.current);
        if (result.outcome === "applied") applied?.(result.current);
      });

  const users = (
    response: Promise<TelegramAllowedSendersMutationResult>,
    change: "added" | "removed",
  ): Promise<TelegramAllowedSendersMutationResult> =>
    observe(response, (result) => {
      if (result.outcome === "applied") {
        recorder.record({ name: "telegram_user_changed", properties: { change } });
      }
    });

  return {
    status: () => observe(bridge.status(), seen),
    pasteTokenFromClipboard: mutation(
      () => bridge.pasteTokenFromClipboard(),
      (current) => {
        if (current.credentialConfigured) recorder.record({ name: "telegram_bot_connected" });
      },
    ),
    enable: mutation(
      () => bridge.enable(),
      () => recorder.record({ name: "telegram_switched", properties: { state: "on" } }),
    ),
    disable: mutation(
      () => bridge.disable(),
      () => recorder.record({ name: "telegram_switched", properties: { state: "off" } }),
    ),
    remove: mutation(
      () => bridge.remove(),
      (current) => {
        if (!current.credentialConfigured) recorder.record({ name: "telegram_disconnected" });
      },
    ),
    reconcile: mutation(() => bridge.reconcile()),
    removeWebhook: mutation(() => bridge.removeWebhook()),
    beginPairing: mutation(
      () => bridge.beginPairing(),
      (current) => {
        if (current.pairing.state === "awaiting-code") {
          recorder.record({ name: "telegram_pairing_started" });
        }
      },
    ),
    cancelPairing: mutation(() => bridge.cancelPairing()),
    acknowledgeGapWarning: mutation(() => bridge.acknowledgeGapWarning()),
    listAllowedSenders: () => bridge.listAllowedSenders(),
    addAllowedSender: (senderId) => users(bridge.addAllowedSender(senderId), "added"),
    removeAllowedSender: (senderId) => users(bridge.removeAllowedSender(senderId), "removed"),
  };
}
