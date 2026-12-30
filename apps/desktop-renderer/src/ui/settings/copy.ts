import { PLATFORM_COPY } from "../../platform-copy";
import { msg, type Message } from "@enduragent/i18n";
import type {
  AthleteSettingsSaveError,
  AthleteSettingsValidationError,
} from "../../settings/athlete-controller";
import type { CredentialSettingsEntry } from "../../settings/credential-controller";
import {
  INTERVALS_DISCONNECT_COPY,
  type IntervalsDisconnectCopy,
} from "../../settings/credential-delete-copy";
import type { ProviderModelValidationError } from "../../settings/provider-model-controller";
import type { SessionSettingField } from "../../settings/session-controller";

export const COACH_VALIDATION_COPY: Readonly<Record<ProviderModelValidationError, Message>> = {
  "model-required": msg("settings.coach.validation.modelRequired"),
  "model-too-long": msg("settings.coach.validation.modelTooLong"),
  "model-control-characters": msg("settings.coach.validation.modelControlCharacters"),
};

export const COACH_SAVE_ERROR_COPY = {
  "invalid-input": msg("settings.coach.error.invalidInput"),
  "credential-required": msg("settings.coach.error.credentialRequired"),
  "runtime-unavailable": msg("settings.coach.error.runtimeUnavailable"),
  "configuration-unavailable": msg("settings.coach.unavailable"),
  "request-failed": msg("settings.coach.error.requestFailed"),
} as const;

export const ATHLETE_VALIDATION_COPY: Readonly<Record<AthleteSettingsValidationError, Message>> = {
  "athlete-required": msg("settings.athlete.validation.athleteRequired"),
  "athlete-whitespace": msg("settings.athlete.validation.athleteWhitespace"),
  "athlete-too-long": msg("settings.athlete.validation.athleteTooLong"),
  "athlete-control-characters": msg("settings.athlete.validation.athleteControlCharacters"),
};

export const ATHLETE_SAVE_ERROR_COPY: Readonly<Record<AthleteSettingsSaveError, Message>> = {
  "credential-required": msg("settings.athlete.error.credentialRequired"),
  "ownership-unavailable": msg("settings.athlete.error.ownershipUnavailable"),
  "training-account-mismatch": msg("settings.athlete.error.trainingAccountMismatch"),
  "managed-by-environment": msg("settings.athlete.error.managedByEnvironment", {
    product: "Enduragent",
  }),
  "request-failed": msg("settings.athlete.error.requestFailed"),
  "not-applied": msg("settings.athlete.error.notApplied"),
  "runtime-unavailable": msg("settings.athlete.error.runtimeUnavailable"),
  "busy-replying": msg("settings.athlete.error.requestFailed"),
};

export const MANAGED_BY_ENVIRONMENT_COPY = msg("settings.managedByEnvironment", {
  product: "Enduragent",
});

export interface ConversationFieldDefinition {
  readonly field: SessionSettingField;
  readonly label: Message;
  readonly help: Message;
}

export const CONVERSATION_FIELDS: readonly ConversationFieldDefinition[] = [
  {
    field: "timezone",
    label: msg("settings.conversation.fields.timezone.label"),
    help: msg("settings.conversation.fields.timezone.help", {
      product: "Enduragent",
      timezone: "Europe/London",
    }),
  },
] as const;

export function conversationSaveErrorCopy(
  reason: "request-failed" | "not-applied" | "runtime-unavailable",
): Message {
  if (reason === "not-applied") {
    return msg("settings.conversation.error.notApplied");
  }
  if (reason === "runtime-unavailable") {
    return msg("settings.conversation.error.runtimeUnavailable");
  }
  return msg("settings.conversation.error.requestFailed");
}

export function credentialRuntimeLabel(state: CredentialSettingsEntry["runtimeState"]): Message {
  if (state === "active") return msg("settings.credentials.runtime.active");
  if (state === "verifying") return msg("settings.credentials.runtime.verifying");
  if (state === "stored-inactive") return msg("settings.credentials.runtime.storedInactive");
  return msg("settings.credentials.runtime.failed");
}

export function credentialFeedbackMessage(value: string): Message | null {
  const confirmation = /^Confirm deletion of the (.+) credential\.$/u.exec(value);
  if (confirmation !== null)
    return msg("settings.credentials.feedback.delete.confirmProvider", {
      provider: confirmation[1] ?? "",
    });
  const deleting = /^Deleting the (.+) credential locally…$/u.exec(value);
  if (deleting !== null)
    return msg("settings.credentials.feedback.delete.deletingProvider", {
      provider: deleting[1] ?? "",
    });
  switch (value) {
    case "Credential deletion could not be confirmed because secure storage could not be verified. Restart Enduragent and reload before trying again.":
      return msg("settings.credentials.feedback.delete.unverified", { product: "Enduragent" });
    case "Unlock your login Keychain outside Enduragent, then Retry.":
      return msg("settings.credentials.feedback.recovery.locked", { product: "Enduragent" });
    case "The credential encryption key is missing. Restore it if possible, then Retry, or remove all credentials and start again.":
      return msg("settings.credentials.feedback.recovery.missing");
    case "Secure credential storage is unavailable. Retry, or remove all credentials and start again.":
      return msg("settings.credentials.feedback.recovery.unavailable");
    case "Enduragent can’t open some saved credentials safely. Enter each affected credential again.":
      return msg("settings.credentials.feedback.recovery.unverified", { product: "Enduragent" });
    case "This credential is managed outside Settings and can’t be deleted here.":
      return msg("settings.credentials.feedback.delete.managed");
    case "That credential is no longer stored. Reload to refresh the list.":
      return msg("settings.credentials.feedback.delete.notStored");
    case "The credential was retained because secure storage could not confirm its encryption key.":
      return msg("settings.credentials.feedback.delete.keyUnverified");
    case "The credential remains stored. No deletion was completed. Try again.":
      return msg("settings.credentials.feedback.delete.retained");
    case "The saved and active credential states could not be reconciled. Reconnect and reload before trying again.":
      return msg("settings.credentials.feedback.delete.reconcileFailed");
    case "The coach could not stop using this credential safely. It was not deleted.":
      return msg("settings.credentials.feedback.delete.stopFailed");
    case "The credential was not deleted. Reconnecting to the coach…":
      return msg("settings.credentials.feedback.delete.reconnecting");
    case "Saved credentials aren’t available. Reconnect and reload.":
      return msg("settings.credentials.feedback.unavailable");
    case "Confirm removal of all credentials.":
      return msg("settings.credentials.feedback.reset.confirm");
    case "Credential removal cancelled.":
      return msg("settings.credentials.feedback.reset.cancelled");
    case "Credential deletion cancelled.":
      return msg("settings.credentials.feedback.delete.cancelled");
    case "Removing all credentials…":
      return msg("settings.credentials.feedback.reset.removing");
    case "Credential removal could not be verified because Settings could not reload. Reconnect and reload.":
      return msg("settings.credentials.feedback.reset.unverified");
    case "Credentials were removed, but Settings could not reload. Reconnect and reload.":
      return msg("settings.credentials.feedback.reset.reloadFailed");
    case "Enduragent could not stop every active credential. Retry to finish removing credentials.":
      return msg("settings.credentials.feedback.reset.stopFailed", { product: "Enduragent" });
    case "Enduragent could not remove every stored credential. Retry.":
      return msg("settings.credentials.feedback.reset.removeFailed", { product: "Enduragent" });
    case "All credentials were removed. Secure storage cleanup will be retried.":
      return msg("settings.credentials.feedback.reset.cleanupPending");
    case "All credentials were removed. Set them up again when you’re ready.":
      return msg("settings.credentials.feedback.reset.removed");
    case "Credential deleted locally, but setup readiness couldn’t be refreshed. Reload credential status.":
      return msg("settings.credentials.feedback.delete.setupRefreshFailed");
    case "Credential deleted locally. Secure storage cleanup will be retried.":
      return msg("settings.credentials.feedback.delete.cleanupPending");
    case "Credential deleted locally. Current credential status couldn’t be refreshed.":
      return msg("settings.credentials.feedback.delete.refreshFailed");
    case "Credential deleted locally.":
      return msg("settings.credentials.feedback.delete.deleted");
    default:
      return null;
  }
}

function intervalsDisconnectMessage(key: IntervalsDisconnectCopy): Message {
  const intervals = "Intervals.icu";
  const product = "Enduragent";
  const computer = PLATFORM_COPY.computer;
  switch (key) {
    case "confirm":
      return msg("settings.credentials.feedback.disconnect.confirm", { intervals });
    case "disconnecting":
      return msg("settings.credentials.feedback.disconnect.disconnecting", { intervals });
    case "cancelled":
      return msg("settings.credentials.feedback.disconnect.cancelled");
    case "revoked":
      return msg("settings.credentials.feedback.disconnect.revoked", { intervals, product });
    case "revokeFailed":
      return msg("settings.credentials.feedback.disconnect.revokeFailed", {
        intervals,
        product,
        computer,
      });
    case "apiKeyRemoved":
      return msg("settings.credentials.feedback.disconnect.apiKeyRemoved", {
        intervals,
        computer,
      });
    case "cleanupPending":
      return msg("settings.credentials.feedback.disconnect.cleanupPending");
    case "refreshFailed":
      return msg("settings.credentials.feedback.disconnect.refreshFailed");
    case "setupRefreshFailed":
      return msg("settings.credentials.feedback.disconnect.setupRefreshFailed");
  }
}

const INTERVALS_DISCONNECT_KEYS = Object.keys(
  INTERVALS_DISCONNECT_COPY,
) as IntervalsDisconnectCopy[];

function intervalsDisconnectMessages(value: string): readonly Message[] | null {
  const messages: Message[] = [];
  let rest = value;
  while (rest.length > 0) {
    const key = INTERVALS_DISCONNECT_KEYS.find((candidate) => {
      const sentence = INTERVALS_DISCONNECT_COPY[candidate];
      return rest === sentence || rest.startsWith(`${sentence} `);
    });
    if (key === undefined) return null;
    messages.push(intervalsDisconnectMessage(key));
    rest = rest.slice(INTERVALS_DISCONNECT_COPY[key].length).trimStart();
  }
  return messages.length === 0 ? null : messages;
}

export function credentialFeedbackMessages(value: string): readonly Message[] | null {
  const message = credentialFeedbackMessage(value);
  return message === null ? intervalsDisconnectMessages(value) : [message];
}

export function conversationValidationMessage(field: SessionSettingField): Message {
  switch (field) {
    case "timezone":
      return msg("settings.conversation.validation.timezone", { timezone: "Europe/London" });
  }
}

export function credentialKindMessage(kind: CredentialSettingsEntry["kind"]): Message {
  switch (kind) {
    case "Provider API key":
      return msg("settings.credentials.kind.provider");
    case "ChatGPT profile":
      return msg("settings.credentials.kind.chatgpt", { chatgpt: "ChatGPT" });
    case "Training account key":
      return msg("settings.credentials.kind.training");
  }
}

export function providerLabelMessage(value: string): Message | null {
  switch (value) {
    case "Claude subscription":
      return msg("settings.coach.providerLabel.claude", { claude: "Claude" });
    case "ChatGPT subscription":
      return msg("settings.coach.providerLabel.chatgpt", { chatgpt: "ChatGPT" });
    case "Codex agent (experimental)":
      return msg("settings.coach.providerLabel.codex", { codex: "Codex" });
    default:
      return null;
  }
}
