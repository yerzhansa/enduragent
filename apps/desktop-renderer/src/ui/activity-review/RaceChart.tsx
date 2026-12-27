import type { PlanCalendarRacePower } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { intervalsActivityOpened } from "../../activity-review/ask-and-open";
import { raceChart, type RaceBarSpan } from "../../activity-review/race-chart";
import { useReviewText } from "./review-text";

function useRaceChartText(power: PlanCalendarRacePower) {
  const { say, format } = usePhrasebook();
  const text = useReviewText();
  const hourly = power.bar === "hour";
  const percent = power.unit === "percent-of-ftp";
  const number = (value: number) => format.number(value, { useGrouping: false });
  return {
    title: percent
      ? hourly
        ? say("activity.review.race.chart.titleHour")
        : say("activity.review.race.chart.titleTwenty")
      : hourly
        ? say("activity.review.race.chart.titleHourWatts")
        : say("activity.review.race.chart.titleTwentyWatts"),
    caption: hourly
      ? say("activity.review.race.chart.captionHour")
      : say("activity.review.race.chart.captionTwenty"),
    span(span: RaceBarSpan): string {
      if (span.kind === "end") {
        return hourly
          ? say("activity.review.race.chart.hoursEnd", { from: number(span.from) })
          : say("activity.review.race.chart.minutesEnd", { from: number(span.from) });
      }
      const values = { from: number(span.from), to: number(span.to) };
      return hourly
        ? say("activity.review.race.chart.hours", values)
        : say("activity.review.race.chart.minutes", values);
    },
    value(value: number | null): string {
      if (value === null) return say("activity.review.race.chart.noPower");
      return percent
        ? say("plan.calendar.workout.percent", { percent: format.number(value) })
        : text.watts(value);
    },
    spoken(part: string, value: number | null): string {
      if (value === null) return say("activity.review.race.chart.valueNone", { part });
      return percent
        ? say("activity.review.race.chart.valuePercent", { part, count: value })
        : say("activity.review.race.chart.valueWatts", { part, count: value });
    },
  };
}

export function RaceChart(props: {
  readonly power: PlanCalendarRacePower;
  readonly intervalsActivityId: string | null;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const text = useRaceChartText(props.power);
  const model = raceChart(props.power);
  const parts = model.bars.map((bar) => ({ ...bar, part: text.span(bar.span) }));
  const label = say("activity.review.race.chart.label", {
    title: text.title,
    values: format.list(
      parts.map((bar) => text.spoken(bar.part, bar.value)),
      { type: "unit", style: "short" },
    ),
  });
  const intervalsId = props.intervalsActivityId;
  return (
    <figure
      className="m-0 flex flex-col rounded-card border border-line bg-surface"
      aria-label={text.title}
      data-race-chart={props.power.bar}
    >
      <div className="px-3.5 pt-3 pb-0.5 text-xs">
        <strong>{text.title}</strong>
      </div>
      <div
        role="img"
        aria-label={label}
        className="flex px-3.5 pt-6 pb-1 text-xs tabular-nums"
        data-race-plot=""
      >
        <div className="relative h-37.5 w-10 shrink-0 self-start">
          <span
            className="absolute right-1.5 translate-y-1/2 text-ink-2"
            style={{ bottom: `${model.grid.percent}%` }}
          >
            {text.value(model.grid.value)}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative flex h-37.5 items-end border-b border-line">
            <div
              className="absolute inset-x-0 border-t border-dashed border-line"
              style={{ bottom: `${model.grid.percent}%` }}
            />
            {parts.map((bar) => (
              <div key={bar.key} className="flex h-full min-w-0 flex-1 items-end justify-center">
                {bar.heightPercent === null ? null : (
                  <div
                    className="relative w-[62%] rounded-chip bg-brand"
                    style={{ height: `${bar.heightPercent}%` }}
                    data-race-bar=""
                  >
                    {bar.labelled ? (
                      <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 font-semibold whitespace-nowrap text-ink">
                        {text.value(bar.value)}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="flex pt-1">
            {parts.map((bar) => (
              <span
                key={bar.key}
                className="min-w-0 flex-1 text-center whitespace-nowrap text-ink-2"
              >
                {bar.labelled ? bar.part : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <caption>{text.title}</caption>
        <thead>
          <tr>
            <th scope="col">{say("activity.review.race.chart.part")}</th>
            <th scope="col">{say("activity.review.stats.power")}</th>
          </tr>
        </thead>
        <tbody>
          {parts.map((bar) => (
            <tr key={bar.key}>
              <th scope="row">{bar.part}</th>
              <td>{text.value(bar.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption className="flex flex-wrap items-baseline gap-x-1 px-3.5 pb-3 text-xs text-ink-2">
        {props.power.unit === "watts" ? (
          <span>{say("activity.review.race.chart.noFtp")}</span>
        ) : null}
        <span>{text.caption}</span>
        {intervalsId === null ? null : (
          <>
            <span>{say("activity.review.race.chart.captionIntervals")}</span>
            <a
              className="text-brand underline-offset-2 hover:underline"
              data-usage="review.ride.open-intervals"
              onClick={intervalsActivityOpened}
              href={`https://intervals.icu/activities/${encodeURIComponent(intervalsId)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {say("activity.review.stats.openIntervals")}
            </a>
          </>
        )}
      </figcaption>
    </figure>
  );
}
