import type {
  PlanCalendarPlannedStep,
  PlanCalendarRideAlignment,
  PlanCalendarRideChart,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { RIDE_CHART, rideChart, type ShapeTone } from "../../activity-review/ride-chart";
import { usePlannedDoneText } from "./planned-done-text";

const SHAPE_CLASS: Readonly<Record<ShapeTone, string>> = {
  "warm-up": "fill-brand/10",
  work: "fill-brand/15",
  easy: "fill-brand/5",
};

export function RideChart(props: {
  readonly steps: readonly PlanCalendarPlannedStep[];
  readonly alignment: PlanCalendarRideAlignment;
  readonly chart: Extract<PlanCalendarRideChart, { kind: "power" }>;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const text = usePlannedDoneText();
  const model = rideChart(props.steps, props.alignment, props.chart);
  const byLap = props.alignment.kind === "laps";
  const lastTick = model.ticks.at(-1)?.minutes;
  return (
    <figure
      className="m-0 flex flex-col rounded-card border border-line bg-surface"
      data-ride-chart={props.alignment.kind}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-3.5 pt-3 pb-0.5 text-xs">
        <strong>
          {byLap
            ? say("activity.review.planned.chart.title")
            : say("activity.review.planned.chart.titleByTime")}
        </strong>
        <span className="ml-auto text-ink-2">{say("activity.review.planned.chart.legend")}</span>
      </div>
      <svg
        viewBox={`0 0 ${RIDE_CHART.width} ${RIDE_CHART.height}`}
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label={say("activity.review.planned.chart.label")}
      >
        <line
          className="stroke-line [stroke-width:1]"
          x1={RIDE_CHART.left}
          x2={RIDE_CHART.right}
          y1={RIDE_CHART.bottom}
          y2={RIDE_CHART.bottom}
        />
        <line
          className="stroke-line [stroke-dasharray:2_4] [stroke-width:1]"
          x1={RIDE_CHART.left}
          x2={RIDE_CHART.right}
          y1={model.grid.y}
          y2={model.grid.y}
        />
        <text
          className="fill-ink-2 text-xs tabular-nums"
          x={RIDE_CHART.left - 6}
          y={model.grid.y + 4}
          textAnchor="end"
        >
          {text.watts(model.grid.watts)}
        </text>
        {model.shapes.map((shape) => (
          <g key={shape.key}>
            <polygon className={SHAPE_CLASS[shape.tone]} points={shape.points} />
            {shape.band === null ? null : <rect className="fill-brand/30" {...shape.band} />}
          </g>
        ))}
        {model.lines.map((points) => (
          <polyline
            key={points}
            className="fill-none stroke-brand [stroke-linejoin:round] [stroke-width:2]"
            points={points}
          />
        ))}
        {model.marks.map((mark) => (
          <g key={mark.key} data-chart-mark={mark.kind}>
            {mark.gap === null ? null : <rect className="fill-warn/20" {...mark.gap} />}
            <circle className="fill-warn" cx={mark.x - 8} cy={RIDE_CHART.top - 6} r={3.5} />
            <text
              className="fill-ink text-xs font-semibold tabular-nums"
              x={mark.x - 1}
              y={RIDE_CHART.top - 2}
            >
              {mark.kind === "short"
                ? say("activity.review.planned.chart.short", { time: text.clock(mark.seconds) })
                : say("activity.review.planned.chart.long", { time: text.clock(mark.seconds) })}
            </text>
          </g>
        ))}
        {model.ticks.map((tick) => (
          <text
            key={tick.minutes}
            className="fill-ink-2 text-xs tabular-nums"
            x={tick.x}
            y={RIDE_CHART.bottom + 18}
            textAnchor={tick.minutes === 0 ? "start" : tick.minutes === lastTick ? "end" : "middle"}
          >
            {tick.minutes === 0
              ? format.number(0)
              : say("activity.review.planned.length.minutes", {
                  minutes: format.number(tick.minutes, { useGrouping: false }),
                })}
          </text>
        ))}
      </svg>
      <figcaption className="px-3.5 pb-3 text-xs text-ink-2">
        {byLap
          ? say("activity.review.planned.chart.captionLaps")
          : say("activity.review.planned.chart.captionByTime")}
      </figcaption>
    </figure>
  );
}
