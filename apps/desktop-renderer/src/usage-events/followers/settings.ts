import type { UsageEventErrorPlace, UsageEventSetting } from "@enduragent/coach-contract";
import { languageDone } from "../../language";
import {
  pendingCredentialRepair,
  type CredentialSettingsState,
} from "../../settings/credential-controller";
import type { TelegramSettingsState } from "../../settings/telegram-controller";
import type { EnduragentState, useEnduragentStore } from "../../state/store";
import { telegramNeedsAttention } from "../telegram-tap";
import type { UsageEventRecorder } from "../types";

type SettingRead =
  | { readonly kind: "saving" }
  | { readonly kind: "saved"; readonly value: string }
  | { readonly kind: "unknown" };

interface SavedSetting {
  readonly setting: UsageEventSetting;
  read(state: EnduragentState): SettingRead;
}

function settingRead(status: string, value: string): SettingRead {
  if (status === "saving") return { kind: "saving" };
  return status === "ready" ? { kind: "saved", value } : { kind: "unknown" };
}

const SAVED_SETTINGS: readonly SavedSetting[] = [
  {
    setting: "language",
    read: ({ settings }) =>
      settingRead(settings.language.status, settings.language.value ?? "automatic"),
  },
  {
    setting: "units",
    read: ({ settings }) => settingRead(settings.units.status, settings.units.value),
  },
  {
    setting: "week-delivery",
    read: ({ calendarSettings: { weekDelivery } }) =>
      "value" in weekDelivery
        ? settingRead(weekDelivery.kind, weekDelivery.value)
        : { kind: "unknown" },
  },
  {
    setting: "start-at-login",
    read: ({ calendarSettings: { startAtLogin } }) =>
      "enabled" in startAtLogin
        ? settingRead(startAtLogin.kind, startAtLogin.enabled ? "on" : "off")
        : { kind: "unknown" },
  },
];

function followSavedSetting(
  { setting, read }: SavedSetting,
  recorder: UsageEventRecorder,
): (state: EnduragentState) => void {
  let known: string | undefined;
  let saving = false;
  return (state) => {
    const next = read(state);
    if (next.kind === "saved") {
      if (saving && next.value !== known) {
        recorder.record({ name: "setting_changed", properties: { setting, value: next.value } });
      }
      known = next.value;
    }
    saving = next.kind === "saving";
  };
}

function followTheme(
  start: EnduragentState,
  recorder: UsageEventRecorder,
): (state: EnduragentState) => void {
  let { appearance, paletteId } = start;
  return (state) => {
    if (state.appearance !== appearance) {
      appearance = state.appearance;
      recorder.record({
        name: "setting_changed",
        properties: { setting: "appearance", value: appearance },
      });
    }
    if (state.paletteId !== paletteId) {
      paletteId = state.paletteId;
      recorder.record({
        name: "setting_changed",
        properties: { setting: "palette", value: paletteId },
      });
    }
  };
}

function followSpendCap(recorder: UsageEventRecorder): (state: EnduragentState) => void {
  let known: EnduragentState["settings"]["spend"]["summary"] = null;
  let settling = false;
  return ({ settings: { spend } }) => {
    if (spend.capOperation.kind !== "idle") {
      settling = true;
      return;
    }
    const summary = spend.summary;
    if (settling && summary !== null) {
      if (summary.dailyCapUsd !== known?.dailyCapUsd) {
        recorder.record({ name: "setting_changed", properties: { setting: "spend-cap" } });
      }
      if (known !== null && summary.capMode !== known.capMode) {
        recorder.record({
          name: "setting_changed",
          properties: { setting: "spend-cap-mode", value: summary.capMode },
        });
      }
    }
    known = summary;
    settling = false;
  };
}

function followSharing(recorder: UsageEventRecorder): (state: EnduragentState) => void {
  let sharing: boolean | undefined;
  return ({ usage: { view } }) => {
    if (view === null) return;
    if (view.sharing && sharing === false) recorder.record({ name: "usage_sharing_turned_on" });
    sharing = view.sharing;
  };
}

function credentialsFailed(credentials: CredentialSettingsState): boolean {
  if (credentials.status === "error" || pendingCredentialRepair(credentials) !== null) return true;
  if (!("recovery" in credentials)) return false;
  const { recovery } = credentials;
  return recovery.state !== "ready" || recovery.unverifiedEnvelopes > 0;
}

function telegramAttentionShown(telegram: TelegramSettingsState): boolean {
  return (
    "telegram" in telegram &&
    telegram.telegram !== null &&
    telegramNeedsAttention(telegram.telegram)
  );
}

function telegramActionFailed(telegram: TelegramSettingsState): boolean {
  if (!("feedback" in telegram)) return false;
  return telegram.feedback?.tone === "error" || telegram.feedback?.tone === "warning";
}

function telegramPairingFailed(telegram: TelegramSettingsState): boolean {
  return "telegram" in telegram && telegram.telegram?.pairing.state === "failed";
}

type ErrorObserver = (state: EnduragentState, appeared: Set<UsageEventErrorPlace>) => void;

interface SettingsError {
  readonly where: UsageEventErrorPlace;
  shown(state: EnduragentState): boolean;
}

const SETTINGS_ERRORS: readonly SettingsError[] = [
  {
    where: "settings.coach-failed",
    shown: ({ settings }) => settings.coach.status === "error",
  },
  {
    where: "settings.conversation-failed",
    shown: ({ settings, conversationHistory }) =>
      settings.conversation.status === "error" ||
      conversationHistory.summary.status === "unavailable",
  },
  {
    where: "settings.spend-failed",
    shown: ({ settings: { spend } }) =>
      spend.status === "unavailable" || spend.capOperation.kind === "error",
  },
  {
    where: "settings.credentials-failed",
    shown: ({ settings }) => credentialsFailed(settings.credentials),
  },
  {
    where: "settings.telegram-attention",
    shown: ({ settings }) => telegramAttentionShown(settings.telegram),
  },
  {
    where: "settings.telegram-attention",
    shown: ({ settings }) => telegramActionFailed(settings.telegram),
  },
  {
    where: "settings.telegram-attention",
    shown: ({ settings }) => telegramPairingFailed(settings.telegram),
  },
  {
    where: "settings.preferences-failed",
    shown: ({ settings, calendarSettings }) =>
      settings.language.status === "unavailable" ||
      settings.units.status === "unavailable" ||
      calendarSettings.weekDelivery.kind === "unavailable",
  },
];

function followError({ where, shown }: SettingsError): ErrorObserver {
  let wasShown = false;
  return (state, appeared) => {
    const isShown = state.activeView === "settings" && languageDone(state) && shown(state);
    if (isShown && !wasShown) appeared.add(where);
    wasShown = isShown;
  };
}

function followFailedRemovals(start: EnduragentState): ErrorObserver {
  let removing = start.settings.credentials.status === "deleting";
  let deletingHistory = start.conversationHistory.deleting;
  return ({ settings, conversationHistory: { deleting, result } }, appeared) => {
    if (removing && settings.credentials.status === "ready") {
      appeared.add("settings.credentials-failed");
    }
    removing = settings.credentials.status === "deleting";
    if (
      deletingHistory &&
      !deleting &&
      (result === "failed" || result === "migration-incomplete")
    ) {
      appeared.add("settings.conversation-failed");
    }
    deletingHistory = deleting;
  };
}

function followErrors(
  start: EnduragentState,
  recorder: UsageEventRecorder,
): (state: EnduragentState) => void {
  const observers = [...SETTINGS_ERRORS.map(followError), followFailedRemovals(start)];
  return (state) => {
    const appeared = new Set<UsageEventErrorPlace>();
    for (const observer of observers) observer(state, appeared);
    for (const where of appeared) recorder.record({ name: "error_shown", properties: { where } });
  };
}

export function followSettingsUsageEvents(
  store: typeof useEnduragentStore,
  recorder: UsageEventRecorder,
): () => void {
  const start = store.getState();
  const observers = [
    ...SAVED_SETTINGS.map((setting) => followSavedSetting(setting, recorder)),
    followTheme(start, recorder),
    followSpendCap(recorder),
    followSharing(recorder),
    followErrors(start, recorder),
  ];
  const observe = (state: EnduragentState): void => {
    for (const observer of observers) observer(state);
  };
  observe(start);
  return store.subscribe(observe);
}
