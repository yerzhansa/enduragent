import type { PlanCreationCardDraft } from "@enduragent/coach-contract";
import { useState, type ReactElement } from "react";
import {
  BLOCK_LABELS,
  phaseSegments,
  segmentDetail,
  segmentLabel,
  weekMinutes,
  workoutDetail,
  type PhaseSegment,
} from "./draft-text";
import { SectionLabel } from "./parts";
import { dateKeyOf } from "../../../coach-chat/rows";
import type { PlanCreationText } from "./text";

const BLOCK_FILL: Readonly<Record<PhaseSegment["block"], string>> = {
  base: "bg-[color-mix(in_srgb,var(--brand)_40%,var(--surface))]",
  build: "bg-brand",
  peak: "bg-ink",
  taper: "bg-[color-mix(in_srgb,var(--ink-2)_45%,var(--surface))]",
};

const BLOCK_RULE: Readonly<Record<PhaseSegment["block"], string>> = {
  base: "border-[color-mix(in_srgb,var(--brand)_40%,var(--surface))]",
  build: "border-brand",
  peak: "border-ink",
  taper: "border-[color-mix(in_srgb,var(--ink-2)_45%,var(--surface))]",
};

const SHOWN_WEEKS = 2;

function PhaseChart(props: {
  readonly draft: PlanCreationCardDraft;
  readonly text: PlanCreationText;
}): ReactElement {
  const { say, whole, calendar } = props.text;
  const draft = props.draft;
  const segments = phaseSegments(draft);
  const peak = Math.max(1, ...draft.weeks.map(weekMinutes));
  const easier = draft.weeks
    .filter((week) => week.phase?.easier === true)
    .map((week) => week.number);
  const eventDate = draft.goal.kind === "event" ? draft.goal.date : null;
  const columns = { gridTemplateColumns: `repeat(${draft.weeks.length},minmax(0,1fr))` };
  const easierText =
    easier.length === 0
      ? null
      : say("coachChat.planCreation.phases.easier", {
          count: easier.length,
          weeks: calendar.list(easier.map(whole)),
        });
  const description = say("coachChat.planCreation.phases.label", {
    count: draft.weeks.length,
    weeks: whole(draft.weeks.length),
    phases: calendar.list(
      segments.map((segment) =>
        say("coachChat.planCreation.phases.segment", {
          phase: segmentLabel(props.text, draft, segment),
          first: whole(segment.first),
          last: whole(segment.last),
        }),
      ),
    ),
  });
  return (
    <figure className="mx-4 my-0 rounded-ctl bg-surface-2 p-3" data-parity="draft.phases">
      <figcaption className="flex items-center gap-3 text-xs leading-4 text-ink-2">
        <span className="flex-1">
          <SectionLabel>{say("coachChat.planCreation.phases.title")}</SectionLabel>
        </span>
        {easierText === null ? null : <span>{easierText}</span>}
      </figcaption>
      <div
        role="img"
        aria-label={easierText === null ? description : `${description} ${easierText}`}
        className="mt-2 grid h-16 items-end gap-1"
        style={columns}
      >
        {draft.weeks.map((week) => {
          const raceWeek = eventDate !== null && week.start <= eventDate && eventDate <= week.end;
          return (
            <span
              key={week.number}
              className={`rounded-chip ${
                week.phase === undefined
                  ? "bg-brand"
                  : week.phase.easier
                    ? "bg-line-2"
                    : BLOCK_FILL[week.phase.block]
              } ${raceWeek ? "outline-2 outline-offset-1 outline-ink" : ""}`}
              style={{ height: `${Math.max(4, Math.round((weekMinutes(week) / peak) * 56))}px` }}
            />
          );
        })}
      </div>
      {segments.length === 0 ? null : (
        <div className="mt-1.5 grid gap-1 text-xs leading-4" style={columns} aria-hidden="true">
          {segments.map((segment) => {
            const detail = segmentDetail(props.text, segment);
            return (
              <span
                key={`${segment.block}:${segment.first}`}
                className={`min-w-0 truncate border-t-2 pt-1 ${BLOCK_RULE[segment.block]}`}
                style={{ gridColumn: `span ${segment.last - segment.first + 1}` }}
              >
                <b className="font-semibold">{segmentLabel(props.text, draft, segment)}</b>
                {detail === null ? null : <span className="text-ink-2"> {detail}</span>}
              </span>
            );
          })}
        </div>
      )}
    </figure>
  );
}

function DraftWeek(props: {
  readonly week: PlanCreationCardDraft["weeks"][number];
  readonly draft: PlanCreationCardDraft;
  readonly text: PlanCreationText;
}): ReactElement {
  const { say, whole, calendar } = props.text;
  const week = props.week;
  const range = calendar.weekRange(dateKeyOf(week.start), dateKeyOf(week.end));
  const label = say("coachChat.planCreation.weeks.heading", { week: whole(week.number) });
  return (
    <section aria-label={label} className="px-4 pt-3" data-parity="draft.week">
      <div className="flex items-baseline gap-2 border-b border-line pb-1.5">
        <h4 className="m-0 text-sm leading-5 font-semibold">{label}</h4>
        <span className="text-xs leading-4 text-ink-2">
          {week.phase === undefined
            ? range
            : say("coachChat.planCreation.weeks.meta", {
                range,
                phase: say(BLOCK_LABELS[week.phase.block]),
              })}
        </span>
        <span className="flex-1" />
        <span className="text-xs leading-4 text-ink-2">
          {calendar.duration(weekMinutes(week) * 60)}
        </span>
      </div>
      {week.workouts.length === 0 ? (
        <p className="m-0 py-2 text-sm leading-5 text-ink-2">
          {say("coachChat.planCreation.noWorkouts")}
        </p>
      ) : (
        week.workouts.map((workout) => {
          const detail = workoutDetail(props.text, workout, props.draft.ftp);
          return (
            <div
              key={workout.id}
              className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line py-2 last:border-b-0"
            >
              <span className="text-sm leading-5 text-ink-2">
                {workout.date === null
                  ? say("coachChat.planCreation.weeks.anyDay")
                  : calendar.weekdayDayMonth(dateKeyOf(workout.date))}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-sm leading-5 font-medium [overflow-wrap:anywhere]">
                  {workout.name}
                </span>
                {detail === null ? null : (
                  <span className="text-xs leading-4 text-ink-2">{detail}</span>
                )}
              </span>
              <span className="text-sm leading-5">{calendar.duration(workout.minutes * 60)}</span>
            </div>
          );
        })
      )}
    </section>
  );
}

export function DraftWeeks(props: {
  readonly draft: PlanCreationCardDraft;
  readonly text: PlanCreationText;
}): ReactElement {
  const { say, whole } = props.text;
  const [all, setAll] = useState(false);
  const weeks = all ? props.draft.weeks : props.draft.weeks.slice(0, SHOWN_WEEKS);
  return (
    <>
      <PhaseChart draft={props.draft} text={props.text} />
      <div data-parity="draft.weeks">
        {weeks.map((week) => (
          <DraftWeek key={week.number} week={week} draft={props.draft} text={props.text} />
        ))}
      </div>
      {props.draft.weeks.length <= SHOWN_WEEKS ? null : (
        <div className="px-4 pt-1 pb-3">
          <button
            type="button"
            data-usage="plan-creation.weeks.toggle-all"
            aria-expanded={all}
            onClick={() => setAll((open) => !open)}
            className="h-8 border-0 bg-transparent p-0 text-sm leading-5 font-medium text-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {all
              ? say("coachChat.planCreation.weeks.showFewer")
              : say("coachChat.planCreation.weeks.showAll", {
                  count: props.draft.weeks.length,
                  weeks: whole(props.draft.weeks.length),
                })}
          </button>
        </div>
      )}
    </>
  );
}
