import type { WorkoutStepView } from "@enduragent/coach-contract";
import { cn } from "@enduragent/ui";
import type { CSSProperties, ReactElement } from "react";
import { runOrder, useWorkoutText, type Power, type Step } from "./text";

const HARD = "bg-brand";
const EASY = "bg-[color-mix(in_srgb,var(--brand)_65%,var(--surface))]";

/** Bar heights run from half to the full height between the lowest and the highest target. */
function bars(steps: readonly WorkoutStepView[], power: Power, tallest: number) {
  const height = (value: number) =>
    power.high === power.low
      ? tallest * 0.75
      : tallest * (0.5 + (0.5 * (value - power.low)) / (power.high - power.low));
  return runOrder(steps).map((step: Step, index) => {
    const { target } = step;
    const hard = step.intent === "work" || target.kind === "max";
    const [from, to] =
      target.kind === "ramp"
        ? [height(target.from), height(target.to)]
        : target.kind === "steady"
          ? Array(2).fill(height((target.low + target.high) / 2))
          : Array(2).fill(target.kind === "max" ? tallest : tallest * 0.35);
    const top = Math.round(Math.max(from, to));
    const style: CSSProperties = { flexGrow: step.seconds, flexBasis: 0, height: top };
    if (from !== to) {
      style.clipPath = `polygon(0 ${Math.round(top - from)}px, 100% ${Math.round(top - to)}px, 100% 100%, 0 100%)`;
    }
    return (
      <div
        key={index}
        className={cn("min-w-px", hard ? HARD : EASY, from === to && "rounded-t-chip")}
        style={style}
      />
    );
  });
}

export function PowerChart(props: {
  readonly steps: readonly WorkoutStepView[];
  readonly power: Power;
  readonly seconds: number;
  readonly caption?: string;
  readonly share?: number;
}): ReactElement {
  const text = useWorkoutText();
  const { steps, power, seconds } = props;
  const length = text.duration(seconds);
  const label =
    props.caption === undefined
      ? text.say("coachChat.workout.chart", { duration: length })
      : text.say("coachChat.workout.chartNamed", { title: props.caption, duration: length });
  return (
    <figure
      role="img"
      aria-label={label}
      className="m-0 min-w-0 rounded-ctl bg-surface-2 p-3"
      style={props.share === undefined ? undefined : { width: `${props.share * 100}%` }}
    >
      <figcaption className="flex justify-between gap-2 text-xs text-ink-2">
        <span className="min-w-0 truncate">{props.caption ?? text.caption(power.unit)}</span>
        <span>{length}</span>
      </figcaption>
      <div className="mt-2 flex h-12 items-end gap-0.5 border-b border-line-2">
        {bars(steps, power, 32)}
      </div>
      <div className="mt-1 flex justify-between text-xs text-ink-2 tabular-nums">
        <span>{text.clock(0)}</span>
        <span>{text.clock(seconds)}</span>
      </div>
    </figure>
  );
}

export function MiniChart(props: {
  readonly steps: readonly WorkoutStepView[];
  readonly power: Power | null;
}): ReactElement {
  return (
    <div aria-hidden="true" className="flex h-7 w-24 shrink-0 items-end gap-px">
      {props.power === null ? null : bars(props.steps, props.power, 22)}
    </div>
  );
}
