import type { UsageEventErrorPlace } from "@enduragent/coach-contract";
import { selectedRide } from "../activity-review/rides";
import { syncFailureShownAtMs } from "../activity-review/sync-failure";
import { replaceWaiting } from "../calendar/approval";
import { languageDone } from "../language";
import type { EnduragentState } from "../state/store";

type ErrorShown = "shown" | "not-shown" | "as-before";
type ErrorPlaces = Partial<Record<UsageEventErrorPlace, ErrorShown>>;

const FTP_ANSWER_FAILED: ReadonlySet<string> = new Set([
  "failed",
  "refused",
  "unavailable",
  "not-allowed",
]);

const shownIf = (failed: boolean): ErrorShown => (failed ? "shown" : "not-shown");

function approveFailed(state: EnduragentState): ErrorShown {
  const covered =
    state.calendarChange.kind !== "closed" ||
    state.calendarMove.kind !== "closed" ||
    state.calendarDetails.kind !== "closed" ||
    state.calendarWorkout.kind !== "closed" ||
    state.calendarCustomWorkout.kind !== "closed";
  if (covered) return "as-before";
  switch (state.calendarApproval.kind) {
    case "ftp-failed":
    case "send-failed":
    case "remove-failed":
    case "refused":
      return "shown";
    default:
      return "not-shown";
  }
}

function cleanupFailed(
  state: EnduragentState,
  read: Parameters<typeof replaceWaiting>[0],
): ErrorShown {
  const banner = state.calendarCleanup;
  if (state.calendarApproval.kind !== "closed" || banner.kind === "retrying") return "as-before";
  if (banner.kind === "hidden") return "not-shown";
  return shownIf(banner.closed !== "replaced" || replaceWaiting(read) === null);
}

function noteFailed(state: EnduragentState): ErrorShown {
  const note = state.calendarWorkoutNote;
  if (state.calendarWorkout.kind !== "open" || note.kind !== "editing") return "not-shown";
  return note.status === "saving" ? "as-before" : shownIf(note.status === "failed");
}

function customActionFailed(state: EnduragentState): boolean {
  const sheet = state.calendarCustomWorkout;
  return (
    sheet.kind === "open" && (sheet.changed.kind === "failed" || sheet.remove.kind === "failed")
  );
}

function ftpFailed(state: EnduragentState): boolean {
  const panel = state.ftpPanel;
  if (!panel.open || panel.kind === "loading") return false;
  if (panel.kind === "unavailable") return true;
  return (
    panel.sheetRead === "failed" ||
    (panel.sheetRead === "fresh" && FTP_ANSWER_FAILED.has(panel.notice))
  );
}

function calendarErrors(state: EnduragentState): ErrorPlaces {
  const page = state.calendar;
  if (page.kind !== "ready")
    return { "calendar.unavailable": shownIf(page.kind === "unavailable") };
  const change = state.calendarChange.kind;
  const details = state.calendarDetails;
  return {
    "calendar.refresh-failed":
      page.refresh === "refreshing" ? "as-before" : shownIf(page.refresh === "failed"),
    "calendar.custom-workouts-failed": shownIf(page.custom?.kind === "failed"),
    "calendar.move-failed": shownIf(state.calendarMove.kind === "failed"),
    "calendar.approve-failed": approveFailed(state),
    "calendar.end-plan-failed": shownIf(details.kind === "open" && details.end?.kind === "failed"),
    "calendar.note-failed": noteFailed(state),
    "calendar.change-failed": shownIf(change === "failed" || change === "unavailable"),
    "calendar.plan-details-failed": shownIf(details.kind === "unavailable"),
    "calendar.custom-action-failed": shownIf(customActionFailed(state)),
    "calendar.today-failed": shownIf(
      state.lifeHappened.open !== "none" && state.lifeHappened.error !== null,
    ),
    "calendar.cleanup-failed": cleanupFailed(state, page.read),
    "review.ftp-failed": shownIf(ftpFailed(state)),
  };
}

function reviewErrors(state: EnduragentState): ErrorPlaces {
  const page = state.activityReview;
  if (page.kind !== "ready") return { "review.unavailable": shownIf(page.kind === "unavailable") };
  if (selectedRide(page.read, page.selectedId) === null) return {};
  const review = state.rideReview;
  return {
    "review.refresh-failed":
      page.refresh === "refreshing" ? "as-before" : shownIf(page.refresh === "failed"),
    "review.sync-failed": shownIf(syncFailureShownAtMs(state) !== null),
    "review.verdict-failed": shownIf(
      review.kind === "unavailable" ||
        (review.kind === "ready" &&
          (review.review.verdict.state === "failed" || review.asking === "failed")),
    ),
    "review.note-failed": shownIf(review.kind === "ready" && review.note === "failed"),
    "review.match-failed": shownIf(page.saving === "failed" || page.saving === "refused"),
    "review.ftp-failed": shownIf(ftpFailed(state)),
  };
}

function errorsOnPage(state: EnduragentState): ErrorPlaces {
  if (!languageDone(state)) return {};
  if (state.activeView === "calendar") return calendarErrors(state);
  return state.activeView === "activity-review" ? reviewErrors(state) : {};
}

export function createTrainingErrorWatch(
  shown: (where: UsageEventErrorPlace) => void,
): (state: EnduragentState) => void {
  let before: ReadonlySet<UsageEventErrorPlace> = new Set();
  return (state) => {
    const now = new Set<UsageEventErrorPlace>();
    for (const [key, error] of Object.entries(errorsOnPage(state))) {
      const where = key as UsageEventErrorPlace;
      if (error === "shown" || (error === "as-before" && before.has(where))) now.add(where);
    }
    for (const where of now) if (!before.has(where)) shown(where);
    before = now;
  };
}
