import type { PlanCalendarStartFtp, PlanCalendarStartFtpFailure } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";

export function ApproveFtpBlock(props: { readonly startFtp: PlanCalendarStartFtp }): ReactElement {
  const { say, format } = usePhrasebook();
  const watts = (value: number) => format.number(value, { useGrouping: false });
  const { startFtp } = props;
  return (
    <div
      className="shrink-0 overflow-hidden rounded-card border border-line"
      data-approve-ftp={startFtp.kind}
    >
      <div className="bg-surface-2 px-2.5 py-1.5 text-xs font-semibold text-ink-2">
        {say("plan.calendar.approve.ftp.header")}
      </div>
      <div
        className="flex flex-col gap-0.5 border-t border-line px-2.5 py-2 text-sm text-ink"
        aria-live="polite"
        data-approve-ftp-line=""
      >
        {startFtp.kind === "sets" ? (
          <>
            <span>{say("plan.calendar.approve.ftp.sets", { watts: watts(startFtp.watts) })}</span>
            <span className="text-xs text-ink-2">{say("plan.calendar.approve.ftp.fromToday")}</span>
          </>
        ) : startFtp.watts === startFtp.chosenWatts ? (
          <span>
            {say("plan.calendar.approve.ftp.icuHasSame", { watts: watts(startFtp.watts) })}
          </span>
        ) : (
          <span>
            {say("plan.calendar.approve.ftp.icuHas", {
              watts: watts(startFtp.watts),
              chosen: watts(startFtp.chosenWatts),
            })}
          </span>
        )}
      </div>
    </div>
  );
}

export function ApproveFtpFailure(props: {
  readonly cause: PlanCalendarStartFtpFailure;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <p
      className="mt-0 mb-3 rounded-card border border-danger bg-danger/10 px-3 py-2.5 text-xs"
      data-approve-ftp-failed={props.cause}
    >
      {props.cause === "no-ride"
        ? say("plan.calendar.approve.ftp.noRide")
        : props.cause === "signed-out"
          ? say("plan.calendar.approve.notConnected")
          : props.cause === "not-allowed"
            ? say("plan.calendar.approve.ftp.notAllowed")
            : say("plan.calendar.approve.ftp.failed")}
    </p>
  );
}
