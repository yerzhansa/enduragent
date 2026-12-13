import type { PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { useCalendarText } from "../../calendar/calendar-text";
import { usePlanDate } from "../../plan-date";
import { FactRow, FactTable } from "../cards/PlanCards";
import { differenceText, keptEditLine, markedRows, splitWeeks } from "./text";

type Race = NonNullable<PlanChangeModel["supportingEvents"]>["before"][number];

export function ChangeFacts(props: {
  readonly change: PlanChangeModel;
  readonly goal: string;
}): ReactElement {
  const { say } = usePhrasebook();
  const planDate = usePlanDate();
  const { change } = props;
  const races = change.supportingEvents;
  const raceList = (list: readonly Race[]) =>
    list
      .map((race) =>
        say("coachChat.planChange.eventValue", {
          name: race.name,
          date: planDate(race.date),
          role: say(
            race.role === "Important"
              ? "coachChat.planChange.eventImportant"
              : "coachChat.planChange.eventTraining",
          ),
        }),
      )
      .join("; ") || say("coachChat.planChange.none");
  return (
    <FactTable label={say("coachChat.planChange.facts")}>
      <FactRow label={say("coachChat.planChange.mainGoal")}>{props.goal}</FactRow>
      {races === undefined ? null : (
        <>
          <FactRow label={say("coachChat.planChange.eventsBefore")}>
            {raceList(races.before)}
          </FactRow>
          <FactRow label={say("coachChat.planChange.eventsAfter")}>{raceList(races.after)}</FactRow>
        </>
      )}
      <FactRow label={say("coachChat.planChange.confidence")}>
        {say("coachChat.planChange.confidenceValue", { confidence: change.confidence })}
      </FactRow>
    </FactTable>
  );
}

export function Difference({ change }: { readonly change: PlanChangeModel }): ReactElement {
  const phrasebook = usePhrasebook();
  const { say, format } = phrasebook;
  const planDate = usePlanDate();
  const text = useCalendarText();
  const formatDate = (civil: string) => planDate(civil);
  const number = (value: number) => format.number(value, { useGrouping: false });
  const { changedWeeks, unchangedWeeks } = splitWeeks(change);
  const marked = markedRows(change);
  const minutesOf = (weeks: PlanChangeModel["totals"]["before"]["weeks"], week: number) => {
    const found = weeks.find(({ number }) => number === week);
    return found === undefined ? say("coachChat.planChange.notInPlan") : number(found.minutes);
  };
  return (
    <>
      {change.diff.length === 0 ? (
        <p className="m-0 text-sm text-ink-2">{say("coachChat.planChange.noChanges")}</p>
      ) : null}
      <FactTable label={say("coachChat.planChange.totals")}>
        {change.diff.map((row) => (
          <FactRow
            key={row.workoutId}
            label={row.before?.name ?? row.after?.name ?? ""}
            className={row.keptEdit === undefined ? undefined : "-mx-2 bg-warn/10 px-2"}
          >
            {differenceText(change, row, phrasebook, formatDate)}
            {row.keptEdit === undefined ? null : (
              <span
                data-kept-edit-mark={row.keptEdit.updated ? "updated" : "replaces"}
                className="mt-1 ml-auto flex w-fit items-center gap-1.5 rounded-full bg-warn/10 px-2 text-xs font-semibold text-ink max-md:ml-0"
              >
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warn" />
                {say(
                  row.keptEdit.updated
                    ? "coachChat.planChange.keptEdit.markUpdated"
                    : "coachChat.planChange.keptEdit.mark",
                )}
              </span>
            )}
          </FactRow>
        ))}
        <FactRow label={say("coachChat.planChange.planTotals")}>
          {say("coachChat.planChange.minuteDifference", {
            before: number(change.totals.before.plan),
            after: number(change.totals.after.plan),
          })}
        </FactRow>
        {changedWeeks.map((week) => (
          <FactRow key={week} label={say("coachChat.planChange.week", { number: number(week) })}>
            {say("coachChat.planChange.minuteDifference", {
              before: minutesOf(change.totals.before.weeks, week),
              after: minutesOf(change.totals.after.weeks, week),
            })}
          </FactRow>
        ))}
      </FactTable>
      {marked.length === 0 ? null : (
        <div data-kept-edit-lines="" className="grid gap-1">
          {marked.map((row) => (
            <p key={row.workoutId} className="m-0 text-xs text-ink-2">
              {keptEditLine(row, text, say)}
            </p>
          ))}
        </div>
      )}
      {unchangedWeeks.length === 0 ? null : (
        <p className="m-0 text-xs text-ink-2" data-parity="plan-change.unchanged-weeks">
          {say("coachChat.planChange.unchangedWeeks", {
            count: unchangedWeeks.length,
            weeks: format.list(unchangedWeeks.map(number)),
          })}
        </p>
      )}
    </>
  );
}
