import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { TriangleAlert } from "lucide-react";
import { useRef, type ReactElement } from "react";
import { syncFailureShownAtMs } from "../../activity-review/sync-failure";
import { setManualSyncFocusTarget } from "../../state/manual-sync-focus";
import { useEnduragentStore } from "../../state/store";
import { intervalsSignInNeedsRenewal } from "../../state/sync-slice";
import { askSyncFrom } from "../../training-context/sync-asked-from";
import { useReviewText } from "./review-text";

export function SyncFailed(): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useReviewText();
  const sync = useEnduragentStore((store) => store.sync);
  const actions = useEnduragentStore((store) => store.syncActions);
  const signInExpired = useEnduragentStore(intervalsSignInNeedsRenewal);
  const failedAtMs = useEnduragentStore(syncFailureShownAtMs);
  const setActiveView = useEnduragentStore((store) => store.setActiveView);
  const retry = useRef<HTMLButtonElement>(null);
  if (failedAtMs === null) return null;
  return (
    <div
      className="mx-5 my-3 flex flex-none flex-wrap items-center gap-2.5 rounded-card border border-warn bg-warn/10 px-3.5 py-2.5 text-sm"
      role="status"
      data-sync-failed=""
    >
      <TriangleAlert className="size-4 text-warn" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {say("activity.review.syncFailed.body", { time: text.clock(failedAtMs) })}
      </span>
      {signInExpired ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          data-usage="review.sync.open-settings"
          onClick={() => setActiveView("settings")}
        >
          {say("activity.review.syncFailed.settings")}
        </Button>
      ) : null}
      <Button
        ref={retry}
        type="button"
        variant="outline"
        size="sm"
        data-usage="review.sync.retry"
        disabled={sync.disabled || actions === null}
        onClick={(event) => {
          const keyboard = event.detail === 0;
          setManualSyncFocusTarget(keyboard ? retry.current : null);
          askSyncFrom("activity-review", () => actions?.request(keyboard ? "keyboard" : "pointer"));
        }}
      >
        {say("activity.review.retry")}
      </Button>
    </div>
  );
}
