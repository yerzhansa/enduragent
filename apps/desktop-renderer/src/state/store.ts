import { create } from "zustand";
import type { ViewId } from "../app/views";
import { applyPalette, type Appearance } from "@enduragent/ui";
import { publishNativeAppearance } from "../theme/nativeAppearance";
import { paletteById } from "@enduragent/ui";
import {
  readStoredAppearance,
  readStoredPaletteId,
  writeStoredAppearance,
  writeStoredPaletteId,
} from "../theme/preferences";
import { createCalendarSlice, type CalendarSlice } from "./calendar-slice";
import { createCalendarApproveSlice, type CalendarApproveSlice } from "./calendar-approve-slice";
import { createCalendarChangeSlice, type CalendarChangeSlice } from "./calendar-change-slice";
import {
  createCalendarLifeHappenedSlice,
  type CalendarLifeHappenedSlice,
} from "./calendar-life-happened-slice";
import { createCalendarMoveSlice, type CalendarMoveSlice } from "./calendar-move-slice";
import { createCalendarDetailsSlice, type CalendarDetailsSlice } from "./calendar-details-slice";
import { createActivityReviewSlice, type ActivityReviewSlice } from "./activity-review-slice";
import { createCalendarWorkoutSlice, type CalendarWorkoutSlice } from "./calendar-workout-slice";
import {
  createCalendarCustomWorkoutSlice,
  type CalendarCustomWorkoutSlice,
} from "./calendar-custom-workout-slice";
import { createCoachChatSlice, type CoachChatSlice } from "./coach-chat-slice";
import {
  createConversationHistorySlice,
  type ConversationHistorySlice,
} from "./conversation-history-slice";
import { createOnboardingSlice, type OnboardingSlice } from "./onboarding-slice";
import { createPlanSlice, type PlanSlice } from "./plan-slice";
import { createSettingsSlice, settingsMutationActive, type SettingsSlice } from "./settings-slice";
import { createSyncSlice, type SyncSlice } from "./sync-slice";
import { createTrainingSlice, type TrainingSlice } from "./training-slice";
import { createTrainingExportSlice, type TrainingExportSlice } from "./training-export-slice";
import { createUsageSlice, type UsageSlice } from "./usage-slice";
import { createFreeCoachSlice, type FreeCoachSlice } from "./free-coach-slice";

export interface EnduragentState
  extends
    CoachChatSlice,
    ConversationHistorySlice,
    CalendarSlice,
    CalendarApproveSlice,
    CalendarChangeSlice,
    CalendarLifeHappenedSlice,
    CalendarMoveSlice,
    CalendarDetailsSlice,
    ActivityReviewSlice,
    CalendarWorkoutSlice,
    CalendarCustomWorkoutSlice,
    SettingsSlice,
    TrainingSlice,
    PlanSlice,
    TrainingExportSlice,
    SyncSlice,
    OnboardingSlice,
    UsageSlice,
    FreeCoachSlice {
  readonly activeView: ViewId;
  readonly paletteId: string;
  readonly appearance: Appearance;
  setActiveView: (view: ViewId) => void;
  setPaletteId: (paletteId: string) => void;
  setAppearance: (appearance: Appearance) => void;
  refreshTheme: () => void;
}

function stamp(paletteId: string, appearance: Appearance): void {
  if (typeof document === "undefined") return;
  applyPalette({
    root: document.documentElement,
    palette: paletteById(paletteId),
    appearance,
  });
}

export const useEnduragentStore = create<EnduragentState>((set, get, api) => ({
  ...createCoachChatSlice(set, get, api),
  ...createConversationHistorySlice(set, get, api),
  ...createCalendarSlice(set, get, api),
  ...createCalendarApproveSlice(set, get, api),
  ...createCalendarChangeSlice(set, get, api),
  ...createCalendarLifeHappenedSlice(set, get, api),
  ...createCalendarMoveSlice(set, get, api),
  ...createCalendarDetailsSlice(set, get, api),
  ...createActivityReviewSlice(set, get, api),
  ...createCalendarWorkoutSlice(set, get, api),
  ...createCalendarCustomWorkoutSlice(set, get, api),
  ...createSettingsSlice(set, get, api),
  ...createTrainingSlice(set, get, api),
  ...createPlanSlice(set, get, api),
  ...createTrainingExportSlice(set, get, api),
  ...createSyncSlice(set, get, api),
  ...createOnboardingSlice(set, get, api),
  ...createUsageSlice(set, get, api),
  ...createFreeCoachSlice(set, get, api),
  activeView: "chat",
  paletteId: readStoredPaletteId(),
  appearance: readStoredAppearance(),
  setActiveView(view) {
    const current = get();
    if (current.activeView === "settings" && settingsMutationActive(current.settings)) return;
    set({
      activeView: view,
      ...(view === "settings" ? {} : { privacyFocusRequested: false }),
    });
  },
  setPaletteId(paletteId) {
    writeStoredPaletteId(paletteId);
    stamp(paletteId, get().appearance);
    set({ paletteId });
  },
  setAppearance(appearance) {
    writeStoredAppearance(appearance);
    publishNativeAppearance(appearance);
    stamp(get().paletteId, appearance);
    set({ appearance });
  },
  refreshTheme() {
    const { paletteId, appearance } = get();
    stamp(paletteId, appearance);
  },
}));

export function bootTheme(): void {
  const { paletteId, appearance } = useEnduragentStore.getState();
  publishNativeAppearance(appearance);
  stamp(paletteId, appearance);
}
