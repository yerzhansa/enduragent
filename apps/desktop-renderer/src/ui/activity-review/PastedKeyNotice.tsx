import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { Info } from "lucide-react";
import type { ReactElement } from "react";
import { setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { intervalsPastedKeyRetired } from "../../state/sync-slice";

/** Tells an athlete with a pasted API key that sync waits for sign-in, and that nothing is lost. */
export function PastedKeyNotice(): ReactElement | null {
  const { say } = usePhrasebook();
  const pastedKey = useEnduragentStore(intervalsPastedKeyRetired);
  const requestIntervalsSignIn = useEnduragentStore((store) => store.requestIntervalsSignIn);
  const setupBusy = useEnduragentStore(setupSignInBlocked);
  if (!pastedKey) return null;
  return (
    <div
      className="mx-5 my-3 flex flex-none flex-wrap items-center gap-2.5 rounded-card border border-line bg-surface px-3.5 py-2.5 text-sm text-ink"
      role="status"
      data-pasted-key-notice=""
    >
      <Info className="size-4 text-ink-2" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {say("activity.review.legacyKey.body", { intervals: "Intervals.icu" })}
      </span>
      <Button
        type="button"
        size="sm"
        disabled={setupBusy}
        data-pasted-key-sign-in=""
        onClick={requestIntervalsSignIn}
      >
        {say("activity.review.legacyKey.signIn")}
      </Button>
    </div>
  );
}
