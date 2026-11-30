import type { PlanCalendarRide } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import {
  POWER_ZONES,
  shownPowerZones,
  type PowerZone,
  type PowerZoneShares,
} from "../../activity-review/power-zones";
import { useCalendarText } from "../calendar/calendar-text";

const MINUTES_PER_HOUR = 60;

const SWATCH: Readonly<Record<PowerZone, string>> = {
  zone1: "bg-brand/45",
  zone2: "bg-brand",
  zone3: "bg-warn",
  zone4Up: "bg-danger",
};

function useZoneText() {
  const { say, format } = usePhrasebook();
  const calendar = useCalendarText();
  const time = (minutes: number): string =>
    minutes < MINUTES_PER_HOUR
      ? say("activity.review.planned.length.minutes", {
          minutes: format.number(minutes, { useGrouping: false }),
        })
      : calendar.duration(minutes * 60);
  return {
    label(shares: PowerZoneShares): string {
      const percent = (zone: PowerZone) =>
        format.number(shares[zone].percent, { useGrouping: false });
      return say("activity.review.zones.label", {
        zone1: percent("zone1"),
        zone2: percent("zone2"),
        zone3: percent("zone3"),
        zone4Up: percent("zone4Up"),
      });
    },
    legend(zone: PowerZone, minutes: number): string {
      switch (zone) {
        case "zone1":
          return say("activity.review.zones.zone1", { time: time(minutes) });
        case "zone2":
          return say("activity.review.zones.zone2", { time: time(minutes) });
        case "zone3":
          return say("activity.review.zones.zone3", { time: time(minutes) });
        case "zone4Up":
          return say("activity.review.zones.zone4Up", { time: time(minutes) });
      }
    },
  };
}

export function PowerZones(props: { readonly ride: PlanCalendarRide }): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useZoneText();
  const shares = shownPowerZones(props.ride);
  if (shares === null) return null;
  const title = say("activity.review.zones.title");
  return (
    <section
      className="flex flex-col gap-2 rounded-card border border-line bg-surface px-3.5 py-3"
      aria-label={title}
      data-power-zones=""
    >
      <strong className="text-xs">{title}</strong>
      <div
        className="flex h-3.5 overflow-hidden rounded-chip"
        role="img"
        aria-label={text.label(shares)}
      >
        {POWER_ZONES.map((zone) =>
          shares[zone].percent === 0 ? null : (
            <span
              key={zone}
              className={SWATCH[zone]}
              style={{ width: `${shares[zone].percent}%` }}
              data-power-zone={zone}
            />
          ),
        )}
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-3.5 gap-y-1 p-0 text-xs text-ink">
        {POWER_ZONES.map((zone) => (
          <li key={zone} className="flex items-center gap-1.25">
            <span className={`size-2.5 shrink-0 rounded-chip ${SWATCH[zone]}`} aria-hidden="true" />
            {text.legend(zone, shares[zone].minutes)}
          </li>
        ))}
      </ul>
    </section>
  );
}
