import type { PlanCalendarRide } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { openFtpFrom } from "../../activity-review/ask-and-open";
import { registerFtpOpener } from "../../activity-review/ftp-opener";
import { showsTargets } from "../../activity-review/planned-done";
import { shownPowerZones } from "../../activity-review/power-zones";
import { shownRideDetail } from "../../activity-review/ride-detail-controller";
import { useEnduragentStore } from "../../state/store";
import { useFtpText } from "./ftp-text";

type FtpUse = "targets" | "zones" | "ride";

function RideFtpText(props: {
  readonly ride: PlanCalendarRide;
  readonly use: FtpUse;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useFtpText();
  const ftp = props.ride.ftp;
  if (ftp.kind === "unknown") return <span>{say("activity.review.ftp.lineNone")}</span>;
  const watts = text.watts(ftp.watts);
  if (ftp.use === "indoor") {
    return (
      <span className="flex flex-col gap-0.5" data-ftp-indoor="">
        <span>
          <strong className="text-sm text-ink">
            {say("activity.review.ftp.indoorWatts", { watts })}
          </strong>{" "}
          {say("activity.review.ftp.indoorSource", { source: text.rideSource(ftp) })}
        </span>
        {ftp.outdoorWatts === null ? null : (
          <span>
            {say("activity.review.ftp.outdoorUses", { watts: text.watts(ftp.outdoorWatts) })}
          </span>
        )}
      </span>
    );
  }
  if (ftp.setBy === "unknown") {
    switch (props.use) {
      case "targets":
        return <span>{say("activity.review.ftp.lineTargetsFrom", { watts })}</span>;
      case "zones":
        return <span>{say("activity.review.ftp.lineZonesFrom", { watts })}</span>;
      case "ride":
        return <span>{say("activity.review.ftp.lineFrom", { watts })}</span>;
    }
  }
  const values = { watts, source: text.rideSource(ftp) };
  switch (props.use) {
    case "targets":
      return <span>{say("activity.review.ftp.lineTargets", values)}</span>;
    case "zones":
      return <span>{say("activity.review.ftp.lineZones", values)}</span>;
    case "ride":
      return <span>{say("activity.review.ftp.line", values)}</span>;
  }
}

export function RideFtpLine(props: { readonly ride: PlanCalendarRide }): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((store) => store.ftpActions);
  const shownTargets = useEnduragentStore((store) => {
    const shown = shownRideDetail(store.rideDetail, props.ride.activityId);
    return shown !== null && showsTargets(shown.detail);
  });
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2" data-ride-ftp="">
      <RideFtpText
        ride={props.ride}
        use={
          props.ride.match.kind === "confirmed" && shownTargets
            ? "targets"
            : shownPowerZones(props.ride) === null
              ? "ride"
              : "zones"
        }
      />
      <Button
        ref={registerFtpOpener}
        type="button"
        variant="outline"
        size="sm"
        data-usage="review.ftp.open"
        onClick={() => openFtpFrom("ride", actions)}
      >
        {say("activity.review.ftp.open")}
      </Button>
    </div>
  );
}
