import { cn } from "@enduragent/ui";
import type { ReactElement } from "react";
import { DayToggles } from "../../kit/DayToggles";
import { Stepper } from "../../kit/Stepper";
import type { PlanCreationText } from "./text";
import { hoursStep, longestStep, toggleDay, type FormStep, type WeekForm } from "./week-form";

/** The hours, ride days and longest ride of a week. The Week step and the Draft chips share them. */

interface Control {
  readonly text: PlanCreationText;
  readonly form: WeekForm;
  readonly onForm: (update: (form: WeekForm) => WeekForm) => void;
  readonly labelledBy: string;
  readonly disabled: boolean;
}

function FormStepper(
  props: Control & {
    readonly value: number | null;
    readonly step: FormStep;
    readonly less: string;
    readonly more: string;
    readonly parity?: string;
  },
): ReactElement {
  const { say, hours } = props.text;
  return (
    <Stepper
      data-parity={props.parity}
      labelledBy={props.labelledBy}
      value={props.value === null ? say("coachChat.planCreation.week.empty") : hours(props.value)}
      decreaseLabel={props.less}
      increaseLabel={props.more}
      canDecrease={props.step.canDecrease}
      canIncrease={props.step.canIncrease}
      disabled={props.disabled}
      onDecrease={() => props.onForm(props.step.decrease)}
      onIncrease={() => props.onForm(props.step.increase)}
    />
  );
}

export function HoursControl(props: Control & { readonly parity?: string }): ReactElement {
  const { say } = props.text;
  return (
    <FormStepper
      {...props}
      value={props.form.hours}
      step={hoursStep(props.form)}
      less={say("coachChat.planCreation.week.less")}
      more={say("coachChat.planCreation.week.more")}
    />
  );
}

export function LongestControl(props: Control & { readonly parity?: string }): ReactElement {
  const { say } = props.text;
  return (
    <FormStepper
      {...props}
      value={props.form.longest}
      step={longestStep(props.form)}
      less={say("coachChat.planCreation.week.shorter")}
      more={say("coachChat.planCreation.week.longer")}
    />
  );
}

/** In the Draft, `keepOne` stops the last ride day from going. */
export function DaysControl(
  props: Control & {
    readonly compact?: boolean;
    readonly keepOne?: boolean;
    readonly parity?: string;
  },
): ReactElement {
  const { form } = props;
  return (
    <DayToggles
      data-parity={props.parity}
      compact={props.compact}
      labelledBy={props.labelledBy}
      days={props.text.dayToggles}
      selected={form.days}
      disabled={props.disabled}
      locked={
        props.keepOne === true
          ? (day) => form.days.length === 1 && form.days.includes(day)
          : undefined
      }
      onToggle={(day) => props.onForm((current) => toggleDay(current, day))}
    />
  );
}

/** Ride days that change each week. Turning it off brings back `days` when none are chosen. */
export function FlexibleControl(
  props: Omit<Control, "labelledBy"> & {
    readonly compact?: boolean;
    readonly days?: readonly number[];
  },
): ReactElement {
  const { say } = props.text;
  const compact = props.compact === true;
  return (
    <label
      className={cn(
        "flex gap-2.5",
        compact ? "items-start gap-2 text-xs leading-4" : "items-center pt-3 text-sm leading-5",
      )}
    >
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-brand"
        checked={props.form.flexible}
        disabled={props.disabled}
        data-parity="week.flexible"
        onChange={(event) => {
          const flexible = event.currentTarget.checked;
          props.onForm((current) => ({
            ...current,
            flexible,
            days:
              !flexible && current.days.length === 0 && props.days !== undefined
                ? props.days
                : current.days,
          }));
        }}
      />
      <span>{say("coachChat.planCreation.week.flexible")}</span>
    </label>
  );
}
