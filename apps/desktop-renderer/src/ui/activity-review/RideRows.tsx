import type {
  PlanCalendarRide,
  PlanCalendarRideIntervals,
  PlanCalendarRideLaps,
  PlanCalendarRideRow,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, InfoTooltip } from "@enduragent/ui";
import { useState, type ReactElement, type ReactNode } from "react";
import {
  RIDE_ROWS_SHOWN_FIRST,
  rideRowCalculated,
  rideRowsColumnId,
  rideRowsColumns,
  type RideRowsColumn,
} from "../../activity-review/ride-rows";
import { shownRideRows } from "../../activity-review/ride-rows-controller";
import { useEnduragentStore } from "../../state/store";
import { useRideRowsText, type RideRowsTable, type RideRowsText } from "./ride-rows-text";

const CELL = "px-2.5 py-1.75 align-top whitespace-nowrap";
const HEADING = `${CELL} text-xs font-semibold text-ink-2`;
const PINNED =
  "sticky left-0 z-1 text-left after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-line";

function Section(props: {
  readonly table: RideRowsTable;
  readonly title: string;
  readonly source: string | null;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section
      className="flex min-w-0 flex-col gap-1.5"
      aria-label={props.title}
      data-ride-rows={props.table}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className="m-0 text-sm font-semibold">{props.title}</h3>
        {props.source === null ? null : (
          <span className="text-xs text-ink-2" data-ride-rows-source="">
            {props.source}
          </span>
        )}
      </div>
      {props.children}
    </section>
  );
}

const RETRY_USAGE = {
  laps: "review.laps.retry",
  intervals: "review.ride-intervals.retry",
} as const;

const SHOW_ALL_USAGE = {
  laps: "review.laps.show-all",
  intervals: "review.ride-intervals.show-all",
} as const;

function Message(props: {
  readonly table: "laps" | "intervals";
  readonly state: string;
  readonly text: string;
  readonly status?: boolean;
  readonly retry?: (() => void) | null;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <div
      className="overflow-hidden rounded-card border border-line bg-surface"
      data-ride-rows-state={props.state}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-xs text-ink-2">
        <span
          className="min-w-0 flex-[1_1_220px]"
          role={props.status === true ? "status" : undefined}
        >
          {props.text}
        </span>
        {props.retry === undefined ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.retry === null}
            data-usage={RETRY_USAGE[props.table]}
            onClick={() => props.retry?.()}
          >
            {say("activity.review.retry")}
          </Button>
        )}
      </div>
    </div>
  );
}

function Value(props: {
  readonly column: RideRowsColumn;
  readonly row: PlanCalendarRideRow;
  readonly text: RideRowsText;
}): ReactElement {
  const { say } = usePhrasebook();
  const { column, row } = props;
  const value = props.text.cell(column, row);
  const missing = (
    <>
      <span className="text-ink-2" aria-hidden="true">
        –
      </span>
      <span className="sr-only">{say("activity.review.stats.notRecorded")}</span>
    </>
  );
  if (column.kind === "name") {
    return (
      <td
        className="max-w-40 overflow-hidden px-2.5 py-1.75 text-left align-top text-ellipsis whitespace-nowrap"
        title={value ?? undefined}
      >
        {value ?? missing}
      </td>
    );
  }
  const quiet = column.kind === "type" && row.type !== "work";
  return (
    <td
      className={`${CELL} tabular-nums ${column.kind === "type" ? "text-left" : "text-right"} ${quiet ? "text-ink-2" : ""}`}
    >
      {value === null ? (
        missing
      ) : rideRowCalculated(row, column) ? (
        <span className="relative inline-block" data-calculated="">
          {value}
          <span className="absolute top-0 left-full text-ink-2" aria-hidden="true">
            *
          </span>
          <span className="sr-only"> {say("activity.review.rows.calculated")}</span>
        </span>
      ) : (
        value
      )}
    </td>
  );
}

function RowsTable(props: {
  readonly table: RideRowsTable;
  readonly title: string;
  readonly rows: readonly PlanCalendarRideRow[];
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useRideRowsText();
  const [all, setAll] = useState(false);
  const columns = rideRowsColumns(props.rows);
  const shown = all ? props.rows : props.rows.slice(0, RIDE_ROWS_SHOWN_FIRST);
  const calculated = props.rows.some((row) => row.calculated.length > 0);
  const infoLabel = say("activity.review.rows.calculatedInfoLabel");
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <div
        className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
        role="group"
        aria-label={props.title}
        tabIndex={0}
        data-ride-rows-scroller=""
      >
        <table className="w-max min-w-full border-collapse text-sm">
          <thead className="bg-surface-2">
            <tr>
              <th scope="col" className={`${HEADING} ${PINNED} bg-surface-2`}>
                <span aria-hidden="true">{say("activity.review.rows.number")}</span>
                <span className="sr-only">
                  {say(
                    props.table === "laps"
                      ? "activity.review.rows.laps.rowLabel"
                      : "activity.review.rows.intervals.rowLabel",
                  )}
                </span>
              </th>
              {columns.map((column) => {
                const heading = text.heading(column);
                const textual = column.kind === "type" || column.kind === "name";
                return (
                  <th
                    key={rideRowsColumnId(column)}
                    scope="col"
                    className={`${HEADING} ${textual ? "text-left" : "text-right"}`}
                    data-column={rideRowsColumnId(column)}
                  >
                    {heading.label}
                    {heading.unit === null ? null : (
                      <span className="block font-normal">{heading.unit}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={index} className="border-t border-line">
                <th
                  scope="row"
                  className={`${CELL} ${PINNED} bg-surface font-semibold tabular-nums`}
                >
                  {text.rowNumber(index)}
                </th>
                {columns.map((column) => (
                  <Value key={rideRowsColumnId(column)} column={column} row={row} text={text} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.rows.length > RIDE_ROWS_SHOWN_FIRST ? (
        <div className="flex border-t border-line px-2.5 py-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={all}
            data-usage={SHOW_ALL_USAGE[props.table]}
            onClick={() => setAll(!all)}
          >
            {all
              ? say("activity.review.rows.showFirst", { rows: RIDE_ROWS_SHOWN_FIRST })
              : say(
                  props.table === "laps"
                    ? "activity.review.rows.laps.showAll"
                    : "activity.review.rows.intervals.showAll",
                  { count: props.rows.length },
                )}
          </Button>
        </div>
      ) : null}
      {calculated ? (
        <div
          className="flex items-center gap-1 border-t border-line px-2.5 py-1 text-xs text-ink-2"
          data-ride-rows-calculated=""
        >
          <span>{say("activity.review.rows.calculatedLine")}</span>
          <InfoTooltip label={infoLabel} title={infoLabel}>
            {say("activity.review.rows.calculatedInfo")}
          </InfoTooltip>
        </div>
      ) : null}
    </div>
  );
}

function Laps(props: {
  readonly activityId: string;
  readonly laps: PlanCalendarRideLaps | "loading";
  readonly waitingForFile: boolean;
  readonly retry: (() => void) | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const title = say("activity.review.rows.laps.title");
  const source = say("activity.review.rows.laps.source");
  const laps = props.laps;
  if (laps === "loading") {
    return (
      <Section table="laps" title={title} source={null}>
        <Message
          table="laps"
          state="loading"
          status
          text={say("activity.review.rows.laps.loading")}
        />
      </Section>
    );
  }
  if (laps.kind === "rows") {
    return (
      <Section table="laps" title={title} source={source}>
        <RowsTable key={props.activityId} table="laps" title={title} rows={laps.rows} />
      </Section>
    );
  }
  if (props.waitingForFile) {
    return (
      <Section table="laps" title={title} source={null}>
        <Message table="laps" state="waiting" text={say("activity.review.rows.laps.waiting")} />
      </Section>
    );
  }
  switch (laps.reason) {
    case "not-recorded":
      return (
        <Section table="laps" title={title} source={source}>
          <Message
            table="laps"
            state="not-recorded"
            text={say("activity.review.rows.laps.notRecorded")}
          />
        </Section>
      );
    case "no-file":
      return (
        <Section table="laps" title={title} source={null}>
          <Message table="laps" state="no-file" text={say("activity.review.rows.laps.noFile")} />
        </Section>
      );
    case "not-read":
      return (
        <Section table="laps" title={title} source={null}>
          <Message
            table="laps"
            state="not-read"
            text={say("activity.review.rows.laps.failed")}
            retry={props.retry}
          />
        </Section>
      );
  }
}

function Intervals(props: {
  readonly activityId: string;
  readonly intervals: PlanCalendarRideIntervals | "loading";
  readonly retry: (() => void) | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const title = say("activity.review.rows.intervals.title");
  const intervals = props.intervals;
  if (intervals === "loading") {
    return (
      <Section table="intervals" title={title} source={null}>
        <Message
          table="intervals"
          state="loading"
          status
          text={say("activity.review.rows.intervals.loading")}
        />
      </Section>
    );
  }
  if (intervals.kind === "rows") {
    return (
      <Section
        table="intervals"
        title={title}
        source={say(
          intervals.source === "intervals-icu"
            ? "activity.review.rows.intervals.source"
            : "activity.review.rows.intervals.sourceSynced",
        )}
      >
        <RowsTable key={props.activityId} table="intervals" title={title} rows={intervals.rows} />
      </Section>
    );
  }
  if (intervals.reason === "not-read") {
    return (
      <Section table="intervals" title={title} source={null}>
        <Message
          table="intervals"
          state="not-read"
          text={say("activity.review.rows.intervals.failed")}
          retry={props.retry}
        />
      </Section>
    );
  }
  return (
    <Section table="intervals" title={title} source={say("activity.review.rows.intervals.source")}>
      <Message
        table="intervals"
        state="not-recorded"
        text={say("activity.review.rows.intervals.notRecorded")}
      />
    </Section>
  );
}

export function RideRows(props: {
  readonly ride: PlanCalendarRide;
  readonly waitingForFile: boolean;
}): ReactElement | null {
  const shown = useEnduragentStore((store) => shownRideRows(store.rideRows, props.ride.activityId));
  const retry = useEnduragentStore((store) => store.retryRideRows);
  if (shown === null) return null;
  const reading = (part: PlanCalendarRideLaps | PlanCalendarRideIntervals): boolean =>
    shown.kind === "ready" && shown.retrying && part.kind === "none" && part.reason === "not-read";
  return (
    <>
      <Laps
        activityId={shown.activityId}
        laps={shown.kind === "loading" || reading(shown.laps) ? "loading" : shown.laps}
        waitingForFile={props.waitingForFile}
        retry={retry}
      />
      <Intervals
        activityId={shown.activityId}
        intervals={
          shown.kind === "loading" || reading(shown.intervals) ? "loading" : shown.intervals
        }
        retry={retry}
      />
    </>
  );
}
