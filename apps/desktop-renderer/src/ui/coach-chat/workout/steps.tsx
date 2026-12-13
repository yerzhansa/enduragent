import type { WorkoutStepView } from "@enduragent/coach-contract";
import { cn } from "@enduragent/ui";
import { Repeat2 } from "lucide-react";
import type { ReactElement } from "react";
import { useWorkoutText, type Step } from "./text";

const ROW = "grid grid-cols-[3.5rem_minmax(0,1fr)_auto] gap-2 py-1.75 pr-3 text-sm";

function StepRow(props: { readonly step: Step; readonly inRepeat: boolean }): ReactElement {
  const text = useWorkoutText();
  const { step } = props;
  return (
    <li className={cn(ROW, props.inRepeat ? "border-t border-line pl-6.75" : "pl-3")}>
      <span className="text-ink-2 tabular-nums">{text.duration(step.seconds)}</span>
      <span className="min-w-0 wrap-anywhere text-ink">{text.stepName(step)}</span>
      <span className="text-right text-ink tabular-nums">{text.target(step)}</span>
    </li>
  );
}

function Rows(props: {
  readonly steps: readonly WorkoutStepView[];
  readonly inRepeat: boolean;
}): ReactElement {
  const text = useWorkoutText();
  return (
    <>
      {props.steps.map((step, index) => {
        if (step.kind === "step") {
          return <StepRow key={index} step={step} inRepeat={props.inRepeat} />;
        }
        const label = text.say("coachChat.workout.repeat", { count: step.times });
        return (
          <li
            key={index}
            data-repeat=""
            className={cn("flex bg-surface-2", props.inRepeat && "border-t border-line")}
          >
            <span aria-hidden="true" className="w-0.75 shrink-0 bg-brand" />
            <div role="group" aria-label={label} className="min-w-0 flex-1">
              <p className="m-0 flex items-center gap-1.5 pt-1.75 pr-3 pb-1.25 pl-2.25 text-xs font-semibold text-ink">
                <Repeat2 aria-hidden="true" className="size-3.5 shrink-0" />
                {label}
              </p>
              <ol className="m-0 list-none p-0">
                <Rows steps={step.steps} inRepeat />
              </ol>
            </div>
          </li>
        );
      })}
    </>
  );
}

/** The steps of a workout. A repeat is indented under a bar with its count (FR-016). */
export function Steps(props: { readonly steps: readonly WorkoutStepView[] }): ReactElement | null {
  const text = useWorkoutText();
  if (props.steps.length === 0) return null;
  return (
    <ol
      aria-label={text.say("coachChat.workout.steps")}
      className="m-0 list-none overflow-hidden rounded-ctl border border-line p-0 [&>li+li]:border-t [&>li+li]:border-line"
    >
      <Rows steps={props.steps} inRepeat={false} />
    </ol>
  );
}
