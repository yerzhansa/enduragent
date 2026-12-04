import type {
  TelegramControlStatus,
  TelegramMutationResult,
  TelegramSettingsBridge,
} from "../settings/telegram-controller";
import type { UsageEventRecorder } from "./types";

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

  return {
    status: () => observe(bridge.status(), seen),
    pasteTokenFromClipboard: mutation(
      () => bridge.pasteTokenFromClipboard(),
      (current) => {
        if (current.credentialConfigured) recorder.record({ name: "telegram_bot_connected" });
      },
    ),
    enable: mutation(() => bridge.enable()),
    disable: mutation(() => bridge.disable()),
    remove: mutation(
      () => bridge.remove(),
      (current) => {
        if (!current.credentialConfigured) recorder.record({ name: "telegram_disconnected" });
      },
    ),
    reconcile: mutation(() => bridge.reconcile()),
    removeWebhook: mutation(() => bridge.removeWebhook()),
    beginPairing: mutation(() => bridge.beginPairing()),
    cancelPairing: mutation(() => bridge.cancelPairing()),
    acknowledgeGapWarning: mutation(() => bridge.acknowledgeGapWarning()),
    listAllowedSenders: () => bridge.listAllowedSenders(),
    addAllowedSender: (senderId) => bridge.addAllowedSender(senderId),
    removeAllowedSender: (senderId) => bridge.removeAllowedSender(senderId),
  };
}
