import type { StateCreator } from "zustand";
import { ACTIVITY_REVIEW_START, type ActivityReviewState } from "../activity-review/controller";
import type { PlanCalendarFtpAnswer } from "@enduragent/coach-contract";
import { FTP_PANEL_START, type FtpPanelState } from "../activity-review/ftp-controller";
import { RIDE_DETAIL_NONE, type RideDetailState } from "../activity-review/ride-detail-controller";
import { RIDE_REVIEW_NONE, type RideReviewState } from "../activity-review/review-controller";
import { RIDE_ROWS_NONE, type RideRowsState } from "../activity-review/ride-rows-controller";
import type { EnduragentState } from "./store";

export interface ActivityReviewActions {
  openRide(activityId: string): void;
  refresh(): void;
  select(activityId: string): void;
  change(): void;
  otherDay(): void;
  closeChoices(): void;
  confirm(planWorkoutId: string): void;
  extra(): void;
  rematch(planWorkoutId: string): void;
  showInCalendar(dateKey: number): void;
  writeAgain(): void;
  saveNote(text: string): void;
  askCoach(draft: string): void;
  checkNow(): void;
}

export interface FtpActions {
  open(): void;
  close(): void;
  answer(answer: PlanCalendarFtpAnswer): void;
  planTest(request: string): void;
}

export interface ActivityReviewSlice {
  readonly activityReview: ActivityReviewState;
  readonly activityReviewActions: ActivityReviewActions | null;
  readonly rideReview: RideReviewState;
  readonly rideDetail: RideDetailState;
  readonly rideRows: RideRowsState;
  readonly retryRideRows: (() => void) | null;
  readonly ftpPanel: FtpPanelState;
  readonly ftpActions: FtpActions | null;
  setActivityReview: (next: ActivityReviewState) => void;
  setRideReview: (next: RideReviewState) => void;
  setRideDetail: (next: RideDetailState) => void;
  setRideRows: (next: RideRowsState) => void;
  bindRetryRideRows: (retry: (() => void) | null) => void;
  bindActivityReviewActions: (actions: ActivityReviewActions | null) => void;
  setFtpPanel: (next: FtpPanelState) => void;
  bindFtpActions: (actions: FtpActions | null) => void;
}

export const createActivityReviewSlice: StateCreator<
  EnduragentState,
  [],
  [],
  ActivityReviewSlice
> = (set) => ({
  activityReview: ACTIVITY_REVIEW_START,
  activityReviewActions: null,
  rideReview: RIDE_REVIEW_NONE,
  rideDetail: RIDE_DETAIL_NONE,
  rideRows: RIDE_ROWS_NONE,
  retryRideRows: null,
  ftpPanel: FTP_PANEL_START,
  ftpActions: null,
  setActivityReview(next) {
    set({ activityReview: next });
  },
  setRideReview(next) {
    set({ rideReview: next });
  },
  setRideDetail(next) {
    set({ rideDetail: next });
  },
  setRideRows(next) {
    set({ rideRows: next });
  },
  bindRetryRideRows(retry) {
    set({ retryRideRows: retry });
  },
  bindActivityReviewActions(actions) {
    set({ activityReviewActions: actions });
  },
  setFtpPanel(next) {
    set({ ftpPanel: next });
  },
  bindFtpActions(actions) {
    set({ ftpActions: actions });
  },
});
