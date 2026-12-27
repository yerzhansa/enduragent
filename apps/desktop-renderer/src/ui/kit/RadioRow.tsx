import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { UsageControlId } from "../../usage-events/control-ids";

export function RadioRow(props: {
  readonly checked: boolean;
  readonly label: ReactNode;
  readonly onSelect: () => void;
  readonly detail?: ReactNode;
  readonly dashed?: boolean;
  readonly trailing?: "next" | "expand" | "none";
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly disabled?: boolean;
  readonly usage?: UsageControlId;
  readonly "data-parity"?: string;
}): ReactElement {
  const trailing = props.trailing ?? "none";
  const Trailing =
    trailing === "next" ? ChevronRight : props.expanded === true ? ChevronUp : ChevronDown;
  return (
    <button
      data-usage={props.usage ?? "kit.radio-row.select"}
      type="button"
      role="radio"
      aria-checked={props.checked}
      aria-expanded={props.expanded}
      aria-controls={props.controls}
      disabled={props.disabled}
      onClick={props.onSelect}
      data-parity={props["data-parity"]}
      className={`flex w-full items-center gap-3 rounded-ctl border-0 px-2 py-2.5 text-left text-ink hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${
        props.checked ? "bg-brand-soft" : "bg-transparent"
      }`}
    >
      <span
        aria-hidden="true"
        className={`size-4.5 shrink-0 rounded-full ${
          props.checked
            ? "border-5 border-brand bg-surface"
            : `border border-line-2 ${props.dashed === true ? "border-dashed" : ""}`
        }`}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm leading-5 font-medium">{props.label}</span>
        {props.detail === undefined ? null : (
          <span className="text-xs leading-4 text-ink-2">{props.detail}</span>
        )}
      </span>
      {trailing === "none" ? null : (
        <Trailing className="size-4 shrink-0 text-ink-2" aria-hidden="true" />
      )}
    </button>
  );
}
