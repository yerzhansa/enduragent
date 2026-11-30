import type { PlanCalendarWeekDelivery } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { ApprovalScope } from "../calendar/approval";
import { APPROVE_SHEET_CLOSED, type ApproveSheetState } from "../calendar/approve-controller";
import { CLEANUP_BANNER_HIDDEN, type CleanupBannerState } from "../calendar/cleanup-controller";
import {
  CALENDAR_SETTINGS_START,
  type CalendarSettingsState,
} from "../calendar/settings-controller";
import type { EnduragentState } from "./store";

export interface CalendarApproveActions {
  open(scope: ApprovalScope): void;
  setRemoveChanges(remove: boolean): void;
  approve(): void;
  notNow(): void;
  retry(): void;
  sendByFeel(): void;
  connect(): void;
}

export interface CalendarCleanupActions {
  retry(): void;
  windowShown(visible: boolean): void;
}

export interface CalendarSettingsActions {
  load(): void;
  setWeekDelivery(value: PlanCalendarWeekDelivery): void;
  setStartAtLogin(enabled: boolean): void;
}

export interface CalendarApproveSlice {
  readonly calendarApproval: ApproveSheetState;
  readonly calendarApproveActions: CalendarApproveActions | null;
  readonly calendarCleanup: CleanupBannerState;
  readonly calendarCleanupActions: CalendarCleanupActions | null;
  readonly calendarSettings: CalendarSettingsState;
  readonly calendarSettingsActions: CalendarSettingsActions | null;
  setCalendarApproval: (next: ApproveSheetState) => void;
  bindCalendarApproveActions: (actions: CalendarApproveActions | null) => void;
  setCalendarCleanup: (next: CleanupBannerState) => void;
  bindCalendarCleanupActions: (actions: CalendarCleanupActions | null) => void;
  setCalendarSettings: (next: CalendarSettingsState) => void;
  bindCalendarSettingsActions: (actions: CalendarSettingsActions | null) => void;
}

export const createCalendarApproveSlice: StateCreator<
  EnduragentState,
  [],
  [],
  CalendarApproveSlice
> = (set) => ({
  calendarApproval: APPROVE_SHEET_CLOSED,
  calendarApproveActions: null,
  calendarCleanup: CLEANUP_BANNER_HIDDEN,
  calendarCleanupActions: null,
  calendarSettings: CALENDAR_SETTINGS_START,
  calendarSettingsActions: null,
  setCalendarApproval(next) {
    set({ calendarApproval: next });
  },
  bindCalendarApproveActions(actions) {
    set({ calendarApproveActions: actions });
  },
  setCalendarCleanup(next) {
    set({ calendarCleanup: next });
  },
  bindCalendarCleanupActions(actions) {
    set({ calendarCleanupActions: actions });
  },
  setCalendarSettings(next) {
    set({ calendarSettings: next });
  },
  bindCalendarSettingsActions(actions) {
    set({ calendarSettingsActions: actions });
  },
});
