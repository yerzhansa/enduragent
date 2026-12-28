import {
  ridePlanEvidence,
  type PlanCalendarRide,
  type PlanCalendarRideHeartRate,
  type PlanCalendarRidePlanDetail,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { InfoTooltip } from "@enduragent/ui";
import type { ReactElement } from "react";
import {
  lapsReadSaid,
  plannedDoneRows,
  summaryOnly,
  underLine,
  type ComparedDetail,
  type LapsReadSaid,
  type StepsDetail,
  type UnderLine,
} from "../../activity-review/planned-done";
import { shownRideDetail } from "../../activity-review/ride-detail-controller";
import { useEnduragentStore } from "../../state/store";
import { usePlannedDoneText } from "./planned-done-text";
import { RaceChart } from "./RaceChart";
import { RideChart } from "./RideChart";

function PlannedDoneTable(props: {
  readonly detail: ComparedDetail;
  readonly line: UnderLine;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = usePlannedDoneText();
  const rows = plannedDoneRows(props.detail);
  const title = say("activity.review.planned.title");
  const missingPower = rows.some((row) => row.missingPower);
  const missingPowerLabel = say("activity.review.planned.missingPowerInfoLabel");
  const heading = "px-2.5 py-1.75 text-left align-top text-xs font-semibold text-ink-2";
  const cell = "px-2.5 py-1.75 text-left align-top";
  const hyphenated = `${cell} hyphens-auto`;
  return (
    <div
      className="overflow-hidden rounded-card border border-line bg-surface"
      data-planned-done={props.detail.kind === "steps" ? props.detail.alignedBy.kind : "whole"}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" aria-label={title}>
          <thead className="bg-surface-2">
            <tr>
              <th scope="col" className={`${heading} w-1/4`}>
                {title}
              </th>
              <th scope="col" className={heading}>
                {say("activity.review.planned.planned")}
              </th>
              <th scope="col" className={heading}>
                {say("activity.review.planned.done")}
              </th>
              <th scope="col" className={heading}>
                {say("activity.review.planned.difference")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const off = row.difference.kind === "off" || row.difference.kind === "not-done";
              const total = row.label.kind === "whole";
              return (
                <tr
                  key={row.key}
                  className={`border-t border-line ${total ? "font-semibold" : ""}`}
                  data-difference={row.difference.kind}
                >
                  <th
                    scope="row"
                    className={`${hyphenated} ${total ? "font-semibold" : "font-normal"}`}
                  >
                    {text.label(row.label).map((run, index) => (
                      <span key={index}>{run}</span>
                    ))}
                  </th>
                  <td className={hyphenated}>{text.planned(row.planned)}</td>
                  <td className={hyphenated}>
                    {text.done(row.done)}
                    {row.missingPower ? (
                      <>
                        <span className="text-ink-2" aria-hidden="true" data-missing-power="">
                          *
                        </span>
                        <span className="sr-only">
                          {" "}
                          {say("activity.review.planned.missingPower")}
                        </span>
                      </>
                    ) : null}
                  </td>
                  <td
                    className={
                      off ? `${cell} font-semibold break-keep text-ink` : `${cell} text-ink-2`
                    }
                  >
                    {off ? (
                      <span className="flex gap-1.5">
                        <span className="flex h-lh items-center" aria-hidden="true">
                          <span className="size-1.75 rounded-full bg-warn" />
                        </span>
                        <span>{text.difference(row.difference)}</span>
                      </span>
                    ) : (
                      text.difference(row.difference)
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {missingPower ? (
        <div
          className="flex items-center gap-1 border-t border-line px-2.5 py-1 text-xs text-ink-2"
          data-planned-done-missing-power=""
        >
          <span>{say("activity.review.planned.missingPowerLine")}</span>
          <InfoTooltip label={missingPowerLabel} title={missingPowerLabel}>
            {say("activity.review.planned.missingPowerInfo")}
          </InfoTooltip>
        </div>
      ) : null}
      {props.line === null ? null : (
        <p
          className="m-0 border-t border-line px-2.5 py-2 text-xs text-ink-2"
          data-planned-done-line={props.line}
        >
          {text.underLine(props.line)}
        </p>
      )}
    </div>
  );
}

function HeartRateCard(props: {
  readonly detail: StepsDetail;
  readonly heartRate: PlanCalendarRideHeartRate;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = usePlannedDoneText();
  const { whole } = props.detail;
  const title = say("activity.review.planned.heartRate.title");
  return (
    <section
      className="flex flex-col gap-2 rounded-card border border-line bg-surface px-4.5 py-4"
      aria-label={title}
    >
      <strong className="text-base">{title}</strong>
      <p className="m-0 text-sm">
        {text.heartRate(whole.plannedS ?? 0, whole.doneS ?? 0, props.heartRate)}
      </p>
    </section>
  );
}

function StepsEvidence(props: { readonly detail: StepsDetail }): ReactElement | null {
  const { say } = usePhrasebook();
  const { detail } = props;
  const chart = detail.alignedBy.chart;
  if (chart.kind === "power") {
    if (detail.alignedBy.kind === "time" && detail.alignedBy.reason === "reading") return null;
    return <RideChart steps={detail.steps} alignment={detail.alignedBy} chart={chart} />;
  }
  if (chart.reason === "too-many-steps") {
    return <p className="m-0 text-xs text-ink-2">{say("activity.review.planned.chart.tooMany")}</p>;
  }
  return null;
}

function LapsReadStatus(props: { readonly said: LapsReadSaid | null }): ReactElement {
  const { say } = usePhrasebook();
  const text = usePlannedDoneText();
  const said = props.said;
  return (
    <span
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-laps-status=""
    >
      {said === null
        ? ""
        : said === "chart"
          ? say("activity.review.planned.chart.title")
          : said === "table"
            ? say("activity.review.planned.title")
            : text.underLine(said)}
    </span>
  );
}

function Comparison(props: {
  readonly detail: PlanCalendarRidePlanDetail;
  readonly ride: PlanCalendarRide;
}): ReactElement | null {
  const detail = props.detail;
  if (detail.kind === "race") {
    return detail.power === null ? null : (
      <RaceChart power={detail.power} intervalsActivityId={props.ride.intervalsActivityId} />
    );
  }
  if (detail.kind === "not-confirmed" || summaryOnly(detail)) return null;
  const evidence = detail.kind === "steps" ? ridePlanEvidence(detail) : null;
  if (detail.kind === "steps" && evidence?.kind === "heart-rate") {
    return <HeartRateCard detail={detail} heartRate={evidence.heartRate} />;
  }
  return (
    <>
      <PlannedDoneTable detail={detail} line={underLine(detail, props.ride.averageHeartRateBpm)} />
      {detail.kind === "steps" ? <StepsEvidence detail={detail} /> : null}
    </>
  );
}

export function PlannedAgainstDone(props: { readonly ride: PlanCalendarRide }): ReactElement {
  const shown = useEnduragentStore((store) =>
    shownRideDetail(store.rideDetail, props.ride.activityId),
  );
  return (
    <>
      <LapsReadStatus
        said={
          shown === null
            ? null
            : lapsReadSaid(shown.detail, shown.waitedForLaps, props.ride.averageHeartRateBpm)
        }
      />
      {shown === null ? null : <Comparison detail={shown.detail} ride={props.ride} />}
    </>
  );
}
