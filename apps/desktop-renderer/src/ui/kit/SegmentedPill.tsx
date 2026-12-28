import { useRef, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { landFocus } from "../focus-landing";
import type { UsageControlId } from "../../usage-events/control-ids";

export interface SegmentedPillOption<Value extends string> {
  readonly value: Value;
  readonly label: ReactNode;
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly trailing?: ReactNode;
  readonly expanded?: boolean;
  readonly controls?: string;
}

export function SegmentedPill<Value extends string>(props: {
  readonly options: readonly SegmentedPillOption<Value>[];
  readonly value: Value | null;
  readonly onChange: (value: Value) => void;
  readonly label?: string;
  readonly labelledBy?: string;
  readonly disabled?: boolean;
  readonly usage?: UsageControlId;
  readonly "data-parity"?: string;
}): ReactElement {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = props.options.findIndex((option) => option.value === props.value);
  const focusable = selectedIndex === -1 ? 0 : selectedIndex;
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + props.options.length) % props.options.length;
    const option = props.options[next];
    if (option === undefined) return;
    props.onChange(option.value);
    const button = buttons.current[next];
    if (button) landFocus(button);
  };
  return (
    <div
      role="radiogroup"
      aria-label={props.label}
      aria-labelledby={props.labelledBy}
      data-parity={props["data-parity"]}
      className="inline-flex shrink-0 gap-0.5 rounded-full border border-line-2 p-0.5"
    >
      {props.options.map((option, index) => {
        const checked = option.value === props.value;
        return (
          <button
            data-usage={props.usage ?? "kit.segmented-pill.select"}
            key={option.value}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.ariaLabel}
            aria-expanded={option.expanded}
            aria-controls={option.controls}
            title={option.title}
            tabIndex={index === focusable ? 0 : -1}
            disabled={props.disabled}
            onClick={() => props.onChange(option.value)}
            onKeyDown={(event) => move(event, index)}
            className={`inline-flex h-7 items-center gap-1 rounded-full border-0 px-3 text-xs leading-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${
              checked ? "bg-brand-soft font-semibold text-brand" : "bg-transparent text-ink-2"
            }`}
          >
            {option.label}
            {option.trailing}
          </button>
        );
      })}
    </div>
  );
}
