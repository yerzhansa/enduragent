import type {
  PlanCalendarCurrentFtp,
  PlanWorkoutBlock,
  PlanWorkoutContent,
  PlanWorkoutStep,
  PlanWorkoutTarget,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { registerFtpOpener } from "../../activity-review/ftp-opener";
import { useCalendarText, type CalendarText } from "./calendar-text";

type Phrasebook = ReturnType<typeof usePhrasebook>;

const ZONE: Readonly<Record<PlanWorkoutContent["zone"], CatalogKey>> = {
  recovery: "plan.calendar.workout.zone.recovery",
  endurance: "plan.calendar.workout.zone.endurance",
  "sweet-spot": "plan.calendar.workout.zone.sweetSpot",
  "ftp-test": "plan.calendar.workout.zone.ftpTest",
};

const WHY: Readonly<Record<PlanWorkoutContent["why"], CatalogKey>> = {
  recover: "plan.calendar.workout.why.recover",
  "aerobic-base": "plan.calendar.workout.why.aerobicBase",
  endurance: "plan.calendar.workout.why.endurance",
  "sustained-power": "plan.calendar.workout.why.sustainedPower",
  "set-ftp": "plan.calendar.workout.why.setFtp",
};

const PART: Readonly<Record<PlanWorkoutStep["part"], CatalogKey>> = {
  "warm-up": "plan.calendar.workout.part.warmUp",
  main: "plan.calendar.workout.part.main",
  interval: "plan.calendar.workout.part.interval",
  recovery: "plan.calendar.workout.part.recovery",
  "cool-down": "plan.calendar.workout.part.coolDown",
};

interface StepRow {
  readonly duration: string;
  readonly label: string;
  readonly target: string;
}

function whole(phrasebook: Phrasebook, value: number): string {
  return phrasebook.format.number(value, { useGrouping: false });
}

function percentText(phrasebook: Phrasebook, target: PlanWorkoutTarget): string {
  const { say } = phrasebook;
  switch (target.kind) {
    case "steady":
      return say("plan.calendar.workout.percent", { percent: whole(phrasebook, target.percent) });
    case "range":
      return say("plan.calendar.workout.percentRange", {
        low: whole(phrasebook, target.low),
        high: whole(phrasebook, target.high),
      });
    case "ramp":
      return say("plan.calendar.workout.percentRamp", {
        from: whole(phrasebook, target.from),
        to: whole(phrasebook, target.to),
      });
    case "max":
      return say("plan.calendar.workout.max");
  }
}

function wattsText(
  phrasebook: Phrasebook,
  target: Exclude<PlanWorkoutTarget, { kind: "max" }>,
  ftp: number,
): string {
  const { say } = phrasebook;
  const watts = (percent: number) => whole(phrasebook, Math.round((ftp * percent) / 100));
  switch (target.kind) {
    case "steady":
      return say("plan.calendar.workout.watts", { watts: watts(target.percent) });
    case "range":
      return say("plan.calendar.workout.wattsRange", {
        low: watts(target.low),
        high: watts(target.high),
      });
    case "ramp":
      return say("plan.calendar.workout.wattsRamp", {
        from: watts(target.from),
        to: watts(target.to),
      });
  }
}

function targetText(phrasebook: Phrasebook, target: PlanWorkoutTarget, ftp: number | null): string {
  const percent = percentText(phrasebook, target);
  return ftp === null || target.kind === "max"
    ? percent
    : phrasebook.say("plan.calendar.workout.targetWatts", {
        percent,
        watts: wattsText(phrasebook, target, ftp),
      });
}

function stepRow(
  phrasebook: Phrasebook,
  text: CalendarText,
  block: PlanWorkoutBlock,
  ftp: number | null,
): StepRow {
  if (block.kind === "step") {
    return {
      duration: text.duration(block.step.seconds),
      label: phrasebook.say(
        block.step.target.kind === "max"
          ? "plan.calendar.workout.part.allOut"
          : PART[block.step.part],
      ),
      target: targetText(phrasebook, block.step.target, ftp),
    };
  }
  const [work, rest] = block.steps;
  return {
    duration: phrasebook.say("plan.calendar.workout.repeat", {
      times: whole(phrasebook, block.times),
      duration: text.duration(work.seconds),
    }),
    label: phrasebook.say("plan.calendar.workout.repeatDetail", {
      duration: text.duration(rest.seconds),
    }),
    target: targetText(phrasebook, work.target, ftp),
  };
}

export function useMainSet(
  content: PlanWorkoutContent | undefined,
  ftp: number | null,
): string | null {
  const phrasebook = usePhrasebook();
  const text = useCalendarText();
  const block = content?.blocks.find(
    (entry) =>
      entry.kind !== "step" || entry.step.part === "main" || entry.step.part === "interval",
  );
  if (block === undefined) return null;
  const work = block.kind === "step" ? block.step : block.steps[0];
  const duration =
    block.kind === "step"
      ? text.duration(work.seconds)
      : phrasebook.say("plan.calendar.workout.repeat", {
          times: whole(phrasebook, block.times),
          duration: text.duration(work.seconds),
        });
  const target =
    ftp === null || work.target.kind === "max"
      ? percentText(phrasebook, work.target)
      : wattsText(phrasebook, work.target, ftp);
  return phrasebook.say("plan.calendar.lifeHappened.mainSet", { duration, target });
}

export function WorkoutContentMeta(props: { readonly content: PlanWorkoutContent }): ReactElement {
  const phrasebook = usePhrasebook();
  return (
    <>
      <span data-workout-load="">
        {phrasebook.say("plan.calendar.workout.load", {
          load: whole(phrasebook, props.content.load),
        })}
      </span>
      <span data-workout-zone={props.content.zone}>{phrasebook.say(ZONE[props.content.zone])}</span>
    </>
  );
}

export function workoutWhy(content: PlanWorkoutContent): CatalogKey {
  return WHY[content.why];
}

export function WorkoutSteps(props: {
  readonly content: PlanWorkoutContent;
  readonly watts: number | null;
}): ReactElement {
  const phrasebook = usePhrasebook();
  const text = useCalendarText();
  const rows = props.content.blocks.map((block) => stepRow(phrasebook, text, block, props.watts));
  return (
    <ul
      className="@container m-0 list-none overflow-hidden rounded-ctl border border-line p-0 text-start font-normal normal-nums wrap-normal"
      aria-label={phrasebook.say("plan.calendar.workout.steps")}
      data-workout-steps=""
    >
      {rows.map((row, index) => (
        <li
          key={`${index}:${row.duration}:${row.label}`}
          className="grid grid-cols-[4rem_minmax(0,1fr)_auto] gap-2 border-t border-line px-3 py-1.75 text-sm first:border-t-0 @max-[22rem]:grid-cols-[4rem_minmax(0,1fr)] @max-[22rem]:gap-y-1"
        >
          <span className="text-ink-2">{row.duration}</span>
          <span className="min-w-0 break-words text-ink">{row.label}</span>
          <span className="text-right text-ink tabular-nums @max-[22rem]:col-start-2 @max-[22rem]:text-left">
            {row.target}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function WorkoutContentDetail(props: {
  readonly content: PlanWorkoutContent;
  readonly ftp: PlanCalendarCurrentFtp | null;
  readonly pendingWatts?: number | null;
  readonly onOpenFtp?: () => void;
}): ReactElement {
  const phrasebook = usePhrasebook();
  const { say } = phrasebook;
  const pending = props.ftp === null ? (props.pendingWatts ?? null) : null;
  return (
    <>
      <WorkoutSteps content={props.content} watts={props.ftp?.watts ?? pending} />
      <div className="flex flex-wrap items-center gap-1.5 rounded-ctl border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
        <p
          className="m-0"
          data-workout-ftp={props.ftp !== null ? "known" : pending !== null ? "pending" : "unknown"}
        >
          {props.ftp !== null
            ? say("plan.calendar.workout.ftpLine", {
                watts: whole(phrasebook, props.ftp.watts),
              })
            : pending !== null
              ? say("plan.calendar.workout.ftpLinePending", { watts: whole(phrasebook, pending) })
              : say("plan.calendar.workout.byFeel")}
        </p>
        {props.ftp === null || props.onOpenFtp === undefined ? null : (
          <Button
            ref={registerFtpOpener}
            type="button"
            variant="outline"
            size="sm"
            data-usage="calendar.workout.open-ftp"
            onClick={props.onOpenFtp}
          >
            {say("activity.review.ftp.open")}
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-1" data-workout-why={props.content.why}>
        <h3 className="m-0 text-xs font-semibold text-ink">
          {say("plan.calendar.workout.whyTitle")}
        </h3>
        <p className="m-0 text-xs text-ink-2">{say(workoutWhy(props.content))}</p>
      </div>
    </>
  );
}
