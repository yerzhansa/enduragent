import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useState, type ReactElement } from "react";
import type { Outcome } from "./commands";

export function PausedNote(props: {
  readonly id?: string;
  readonly paused: boolean;
  readonly outcome: Outcome | null;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const paused = props.paused || props.outcome === "paused";
  const [seenPause, setSeenPause] = useState(paused);
  useEffect(() => {
    if (paused) setSeenPause(true);
  }, [paused]);
  if (!paused && !seenPause) return null;
  return (
    <div id={props.id} role="status" className="grid gap-0.5 text-xs">
      {paused ? (
        <>
          <p className="m-0 font-semibold text-ink">{say("coachChat.planChange.stale")}</p>
          <p className="m-0 text-ink-2">{say("coachChat.planChange.staleNext")}</p>
        </>
      ) : (
        <p className="m-0 text-ink-2">{say("coachChat.planChange.synced")}</p>
      )}
    </div>
  );
}
