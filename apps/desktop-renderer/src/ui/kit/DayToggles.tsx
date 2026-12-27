import type { ReactElement } from "react";
import type { UsageControlId } from "../../usage-events/control-ids";

export interface DayToggle {
  readonly value: number;
  readonly short: string;
  readonly long: string;
}

export function DayToggles(props: {
  readonly days: readonly DayToggle[];
  readonly selected: readonly number[];
  readonly onToggle: (value: number) => void;
  readonly label?: string;
  readonly labelledBy?: string;
  readonly disabled?: boolean;
  readonly locked?: (value: number) => boolean;
  readonly compact?: boolean;
  readonly usage?: UsageControlId;
  readonly "data-parity"?: string;
}): ReactElement {
  return (
    <div
      role="group"
      aria-label={props.label}
      aria-labelledby={props.labelledBy}
      data-parity={props["data-parity"]}
      className={props.compact === true ? "flex justify-between" : "flex gap-1"}
    >
      {props.days.map((day) => {
        const pressed = props.selected.includes(day.value);
        return (
          <button
            data-usage={props.usage ?? "kit.day-toggles.day"}
            key={day.value}
            type="button"
            aria-pressed={pressed}
            aria-label={day.long}
            disabled={props.disabled === true || props.locked?.(day.value) === true}
            onClick={() => props.onToggle(day.value)}
            className={`grid place-items-center rounded-ctl border p-0 text-xs leading-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${
              props.compact === true ? "h-7 w-6" : "size-8"
            } ${
              pressed
                ? "border-brand bg-brand-soft font-semibold text-brand"
                : "border-line-2 bg-surface text-ink-2"
            }`}
          >
            {day.short}
          </button>
        );
      })}
    </div>
  );
}
