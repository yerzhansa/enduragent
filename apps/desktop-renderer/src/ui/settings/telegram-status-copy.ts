import type { Phrasebook } from "@enduragent/i18n/messages";
import { PLATFORM_COPY, platformCredentialRecoveryAction } from "../../platform-copy";
import type { TelegramControlStatus } from "../../settings/telegram-controller";

export function channelLabel(status: TelegramControlStatus, say: Phrasebook["say"]): string {
  if (status.channel.state === "online") return say("settings.telegram.channel.online");
  if (status.channel.state === "starting") return say("settings.telegram.channel.connecting");
  if (status.channel.state === "suspended") return say("settings.telegram.channel.suspended");
  if (status.channel.state === "offline-retrying")
    return say("settings.telegram.channel.reconnecting");
  if (status.channel.state === "conflict") return say("settings.telegram.channel.conflict");
  if (status.channel.state === "invalid-token")
    return say("settings.telegram.channel.tokenRejected");
  if (status.channel.state === "transfer-required")
    return say("settings.telegram.channel.transferRequired");
  if (status.channel.state === "failed") return say("settings.telegram.channel.failed");
  if (status.channel.state === "waiting-for-credential")
    return say("settings.telegram.channel.waitingForCredential");
  return say("settings.telegram.channel.off");
}

export function channelTone(status: TelegramControlStatus): "active" | "failed" | "idle" {
  if (status.channel.state === "online") return "active";
  if (
    status.channel.state === "conflict" ||
    status.channel.state === "invalid-token" ||
    status.channel.state === "transfer-required" ||
    status.channel.state === "failed"
  ) {
    return "failed";
  }
  return "idle";
}

export function attentionCopy(
  status: TelegramControlStatus,
  say: Phrasebook["say"],
): string | null {
  if (status.channel.state === "conflict") {
    return say("settings.telegram.attention.conflict");
  }
  if (status.channel.state === "transfer-required") {
    return say("settings.telegram.attention.transferRequired", { product: "Enduragent" });
  }
  if (status.channel.state === "invalid-token") {
    return say("settings.telegram.attention.invalidToken", {
      botFather: "BotFather",
      telegram: "Telegram",
    });
  }
  if (status.channel.state === "failed") {
    if (status.channel.errorCode === "telegram-credential-encryption-unavailable") {
      return say("settings.telegram.attention.encryption", {
        product: "Enduragent",
        recoveryAction: say(platformCredentialRecoveryAction()),
      });
    }
    if (status.channel.errorCode === "telegram-credential-unsafe-backend") {
      return say("settings.telegram.attention.unsafeBackend", { product: "Enduragent" });
    }
    if (status.channel.errorCode === "telegram-credential-unavailable") {
      return say("settings.telegram.attention.credentialUnavailable", { product: "Enduragent" });
    }
    if (status.channel.errorCode === "telegram-credential-storage-failed") {
      return say("settings.telegram.attention.storageFailed");
    }
    if (status.channel.errorCode === "telegram-settings-storage-uncertain") {
      return say("settings.telegram.attention.storageUncertain", { telegram: "Telegram" });
    }
    if (status.channel.errorCode === "telegram-daemon-unavailable") {
      return say("settings.telegram.attention.daemonUnavailable", { product: "Enduragent" });
    }
    if (status.channel.errorCode === "telegram-drain-required") {
      return say("settings.telegram.attention.drainRequired", { telegram: "Telegram" });
    }
    if (status.channel.errorCode === "telegram-home-mismatch") {
      return say("settings.telegram.attention.homeMismatch", { product: "Enduragent" });
    }
    return say("settings.telegram.attention.startFailed", {
      product: "Enduragent",
      telegram: "Telegram",
    });
  }
  if (status.channel.state === "offline-retrying") {
    return say("settings.telegram.attention.offline", {
      product: "Enduragent",
      telegram: "Telegram",
      computer: PLATFORM_COPY.computer,
    });
  }
  return null;
}

export function pairingFailureCopy(
  status: TelegramControlStatus,
  say: Phrasebook["say"],
): string | null {
  if (status.pairing.state === "expired") {
    return say("settings.telegram.pairing.expired");
  }
  if (status.pairing.state !== "failed") return null;
  if (status.pairing.errorCode === "telegram-pairing-storage-uncertain") {
    return say("settings.telegram.pairing.storageUncertain", {
      product: "Enduragent",
      telegram: "Telegram",
    });
  }
  if (status.pairing.errorCode === "telegram-pairing-storage-failed") {
    return say("settings.telegram.pairing.storageFailed", { telegram: "Telegram" });
  }
  if (status.pairing.errorCode === "telegram-pairing-refused") {
    return say("settings.telegram.pairing.refused");
  }
  return say("settings.telegram.pairing.unavailable", { telegram: "Telegram" });
}

export function parseSenderId(value: string): number | null {
  const trimmed = value.trim();
  if (!/^[1-9]\d*$/u.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 10 ? parsed : null;
}
