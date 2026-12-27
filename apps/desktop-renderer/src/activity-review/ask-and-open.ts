import type { ActivityReviewActions, FtpActions } from "../state/activity-review-slice";
import { useEnduragentStore } from "../state/store";
import { recordUsage } from "../usage-events/record";

export function openFtpFrom(
  from: "workout" | "ride" | "next-card",
  actions: FtpActions | null,
): void {
  if (actions === null) return;
  if (!useEnduragentStore.getState().ftpPanel.open) {
    recordUsage({ name: "ftp_sheet_opened", properties: { from } });
  }
  actions.open();
}

export function askCoachFrom(
  from: "ride" | "next-card",
  actions: ActivityReviewActions | null,
  draft: string,
): void {
  if (actions === null) return;
  recordUsage({ name: "ask_coach_opened", properties: { from } });
  actions.askCoach(draft);
}

export function intervalsActivityOpened(): void {
  recordUsage({ name: "external_link_opened", properties: { target: "intervals-activity" } });
}
