import { Minus, Plus } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { UsageControlId } from "../../usage-events/control-ids";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function Stepper(props: {
  readonly value: ReactNode;
  readonly decreaseLabel: string;
  readonly increaseLabel: string;
  readonly canDecrease: boolean;
  readonly canIncrease: boolean;
  readonly onDecrease: () => void;
  readonly onIncrease: () => void;
  readonly labelledBy?: string;
  readonly label?: string;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly tone?: "neutral" | "brand";
  readonly usage?: { readonly decrease: UsageControlId; readonly increase: UsageControlId };
  readonly "data-parity"?: string;
}): ReactElement {
  const height = props.compact === true ? "h-7" : "h-8";
  const width = props.compact === true ? "w-7" : "w-8";
  const button = `grid ${width} h-full shrink-0 place-items-center border-0 bg-transparent text-ink disabled:cursor-default disabled:text-ink-3 ${FOCUS_RING}`;
  return (
    <div
      role="group"
      aria-labelledby={props.labelledBy}
      aria-label={props.label}
      data-parity={props["data-parity"]}
      className={`inline-flex ${height} shrink-0 items-center rounded-ctl border ${
        props.tone === "brand" ? "border-brand" : "border-line-2"
      } bg-surface`}
    >
      <button
        data-usage={props.usage?.decrease ?? "kit.stepper.decrease"}
        type="button"
        className={button}
        aria-label={props.decreaseLabel}
        disabled={props.disabled === true || !props.canDecrease}
        onClick={props.onDecrease}
      >
        <Minus className="size-3.5" aria-hidden="true" />
      </button>
      <span
        aria-live="polite"
        className={`text-center text-sm font-medium leading-5 ${
          props.compact === true ? "min-w-18" : "min-w-14"
        } ${props.tone === "brand" ? "text-brand" : "text-ink"}`}
      >
        {props.value}
      </span>
      <button
        data-usage={props.usage?.increase ?? "kit.stepper.increase"}
        type="button"
        className={button}
        aria-label={props.increaseLabel}
        disabled={props.disabled === true || !props.canIncrease}
        onClick={props.onIncrease}
      >
        <Plus className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
