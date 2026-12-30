import type { LanguageTag, SpendCapMode, UnitsPreference } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { DesktopCredentialId } from "../onboarding/bridge";
import {
  closedCredentialSettings,
  type CredentialSettingsState,
} from "../settings/credential-controller";
import type { LanguagePreferenceViewState } from "../settings/language-controller";
import type { ProviderModelSettingsState } from "../settings/provider-model-controller";
import type { SessionSettingField, SessionSettingsState } from "../settings/session-controller";
import { INITIAL_SPEND_METER_STATE, type SpendMeterState } from "../spend-meter/controller";
import type { UnitsPreferenceViewState } from "../training-context/controller";
import type { DesktopUpdatePendingAction, DesktopUpdateState } from "../update/controller";
import type { EnduragentState } from "./store";

interface SettingsPanesPort {
  activate(): void;
  close(): void;
}

export interface CoachSettingsPort {
  retry(): void;
  changeProvider(provider: string): void;
  changeModel(model: string): void;
  changeCustomModel(model: string): void;
  commitCustomModel(): void;
  openSetup(): void;
}

export interface CredentialSettingsPort {
  retry(): void;
  requestDelete(credential: DesktopCredentialId): void;
  requestReset?(): void;
  cancelDelete(): void;
  confirmDelete(): void;
  setupOpened(): void;
}

export interface ConversationSettingsPort {
  retry(): void;
  change(field: SessionSettingField, value: string): void;
  commit(): void;
}

export interface SpendSettingsPort {
  changeCap(value: string): void;
  commitCap(): void;
  retryCap(): void;
  setMode(mode: SpendCapMode): void;
}

export interface UpdateSettingsPort {
  activate(): void;
}

export interface LanguageSettingsPort {
  set(value: LanguageTag | null): void;
}

interface UnitsSettingsPort {
  set(value: UnitsPreference): void;
}

interface SettingsPorts {
  readonly panes: SettingsPanesPort;
  readonly coach: CoachSettingsPort;
  readonly credentials: CredentialSettingsPort;
  readonly conversation: ConversationSettingsPort;
  readonly spend: SpendSettingsPort;
  readonly update: UpdateSettingsPort;
  readonly units: UnitsSettingsPort;
  readonly language: LanguageSettingsPort;
}

export interface UpdateSurfaceState {
  readonly state: DesktopUpdateState;
  readonly pendingAction: DesktopUpdatePendingAction;
}

interface SettingsSurfaceState {
  readonly savingOwners: readonly string[];
  readonly coach: ProviderModelSettingsState;
  readonly credentials: CredentialSettingsState;
  readonly conversation: SessionSettingsState;
  readonly spend: SpendMeterState;
  readonly update: UpdateSurfaceState;
  readonly units: UnitsPreferenceViewState;
  readonly language: LanguagePreferenceViewState;
}

export const CLOSED_PANE = Object.freeze({ status: "closed" } as const);

const EMPTY_UPDATE_SURFACE: UpdateSurfaceState = Object.freeze({
  state: Object.freeze({ status: "idle" as const }),
  pendingAction: "hydrating" as const,
});

export const EMPTY_SETTINGS_SURFACE: SettingsSurfaceState = Object.freeze({
  savingOwners: Object.freeze([]),
  coach: CLOSED_PANE,
  credentials: CLOSED_PANE,
  conversation: CLOSED_PANE,
  spend: INITIAL_SPEND_METER_STATE,
  update: EMPTY_UPDATE_SURFACE,
  language: Object.freeze({ status: "loading" as const, value: null }),
  units: Object.freeze({
    status: "loading" as const,
    value: "metric" as const,
    source: "default" as const,
  }),
});

export interface SettingsSlice {
  readonly settings: SettingsSurfaceState;
  readonly settingsPorts: SettingsPorts | null;
  bindSettingsPorts: (ports: SettingsPorts | null) => void;
  patchSettings: (patch: Partial<SettingsSurfaceState>) => void;
  beginSettingsMutation: (owner: string) => (() => void) | null;
  closeSettingsPanes: () => void;
}

export function settingsMutationActive(state: Pick<SettingsSurfaceState, "savingOwners">): boolean {
  return state.savingOwners.length > 0;
}

export const createSettingsSlice: StateCreator<EnduragentState, [], [], SettingsSlice> = (
  set,
  get,
) => ({
  settings: EMPTY_SETTINGS_SURFACE,
  settingsPorts: null,
  bindSettingsPorts(ports) {
    set({ settingsPorts: ports });
  },
  patchSettings(patch) {
    set({ settings: { ...get().settings, ...patch } });
  },
  beginSettingsMutation(owner) {
    if (settingsMutationActive(get().settings)) return null;
    set({ settings: { ...get().settings, savingOwners: [owner] } });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const settings = get().settings;
      set({
        settings: {
          ...settings,
          savingOwners: settings.savingOwners.filter((entry) => entry !== owner),
        },
      });
    };
  },
  closeSettingsPanes() {
    get().settingsPorts?.panes.close();
    const credentials = closedCredentialSettings(get().settings.credentials);
    set({
      settings: {
        ...get().settings,
        coach: CLOSED_PANE,
        credentials,
        conversation: CLOSED_PANE,
      },
    });
  },
});
