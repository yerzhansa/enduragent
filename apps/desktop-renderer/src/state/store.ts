import { create } from "zustand";
import type { ViewId } from "../app/views";
import { applyPalette, resolveTheme, type Appearance, type ResolvedTheme } from "@enduragent/ui";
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
  createCalendarCoachChangeSlice,
  type CalendarCoachChangeSlice,
} from "./calendar-coach-change-slice";
import {
  createCalendarLifeHappenedSlice,
  type CalendarLifeHappenedSlice,
} from "./calendar-life-happened-slice";
import { createCalendarMoveSlice, type CalendarMoveSlice } from "./calendar-move-slice";
import { createCalendarDetailsSlice, type CalendarDetailsSlice } from "./calendar-details-slice";
import { createActivityReviewSlice, type ActivityReviewSlice } from "./activity-review-slice";
import { createCalendarWorkoutSlice, type CalendarWorkoutSlice } from "./calendar-workout-slice";
import { createChatSlice, type ChatSlice } from "./chat-slice";
import { createCoachChatSlice, type CoachChatSlice } from "./coach-chat-slice";
import { createCoachCardSlice, type CoachCardSlice } from "./coach-card-slice";
import {
  createConversationHistorySlice,
  type ConversationHistorySlice,
} from "./conversation-history-slice";
import { createOnboardingSlice, type OnboardingSlice } from "./onboarding-slice";
import { createPlanSlice, type PlanSlice } from "./plan-slice";
import { createRideImportSlice, type RideImportSlice } from "./ride-import-slice";
import { createSettingsSlice, settingsMutationActive, type SettingsSlice } from "./settings-slice";
import { createSyncSlice, type SyncSlice } from "./sync-slice";
import { createTrainingSlice, type TrainingSlice } from "./training-slice";
import { createTrainingExportSlice, type TrainingExportSlice } from "./training-export-slice";
import { createUsageSlice, type UsageSlice } from "./usage-slice";

export interface EnduragentState
  extends
    ChatSlice,
    CoachChatSlice,
    CoachCardSlice,
    ConversationHistorySlice,
    CalendarSlice,
    CalendarApproveSlice,
    CalendarChangeSlice,
    CalendarCoachChangeSlice,
    CalendarLifeHappenedSlice,
    CalendarMoveSlice,
    CalendarDetailsSlice,
    ActivityReviewSlice,
    CalendarWorkoutSlice,
    SettingsSlice,
    TrainingSlice,
    PlanSlice,
    TrainingExportSlice,
    SyncSlice,
    RideImportSlice,
    OnboardingSlice,
    UsageSlice {
  readonly activeView: ViewId;
  readonly paletteId: string;
  readonly appearance: Appearance;
  readonly theme: ResolvedTheme;
  readonly runtimeReady: boolean;
  setActiveView: (view: ViewId) => void;
  setPaletteId: (paletteId: string) => void;
  setAppearance: (appearance: Appearance) => void;
  refreshTheme: () => void;
  markRuntimeReady: () => void;
}

function stamp(paletteId: string, appearance: Appearance): ResolvedTheme {
  if (typeof document === "undefined") return resolveTheme(appearance);
  return applyPalette({
    root: document.documentElement,
    palette: paletteById(paletteId),
    appearance,
  });
}

export const useEnduragentStore = create<EnduragentState>((set, get, api) => ({
  ...createChatSlice(set, get, api),
  ...createCoachChatSlice(set, get, api),
  ...createCoachCardSlice(set, get, api),
  ...createConversationHistorySlice(set, get, api),
  ...createCalendarSlice(set, get, api),
  ...createCalendarApproveSlice(set, get, api),
  ...createCalendarChangeSlice(set, get, api),
  ...createCalendarCoachChangeSlice(set, get, api),
  ...createCalendarLifeHappenedSlice(set, get, api),
  ...createCalendarMoveSlice(set, get, api),
  ...createCalendarDetailsSlice(set, get, api),
  ...createActivityReviewSlice(set, get, api),
  ...createCalendarWorkoutSlice(set, get, api),
  ...createSettingsSlice(set, get, api),
  ...createTrainingSlice(set, get, api),
  ...createPlanSlice(set, get, api),
  ...createTrainingExportSlice(set, get, api),
  ...createSyncSlice(set, get, api),
  ...createRideImportSlice(set, get, api),
  ...createOnboardingSlice(set, get, api),
  ...createUsageSlice(set, get, api),
  activeView: "chat",
  paletteId: readStoredPaletteId(),
  appearance: readStoredAppearance(),
  theme: resolveTheme(readStoredAppearance()),
  runtimeReady: false,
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
    set({ paletteId, theme: stamp(paletteId, get().appearance) });
  },
  setAppearance(appearance) {
    writeStoredAppearance(appearance);
    publishNativeAppearance(appearance);
    set({ appearance, theme: stamp(get().paletteId, appearance) });
  },
  refreshTheme() {
    const { paletteId, appearance } = get();
    set({ theme: stamp(paletteId, appearance) });
  },
  markRuntimeReady() {
    set({ runtimeReady: true });
  },
}));

export function bootTheme(): ResolvedTheme {
  const { paletteId, appearance } = useEnduragentStore.getState();
  publishNativeAppearance(appearance);
  const theme = stamp(paletteId, appearance);
  useEnduragentStore.setState({ theme });
  return theme;
}
