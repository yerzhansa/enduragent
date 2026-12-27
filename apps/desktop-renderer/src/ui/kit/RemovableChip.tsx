import { X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { UsageControlId } from "../../usage-events/control-ids";

export function RemovableChip(props: {
  readonly children: ReactNode;
  readonly removeLabel: string;
  readonly onRemove: () => void;
  readonly disabled?: boolean;
  readonly usage?: UsageControlId;
  readonly "data-parity"?: string;
}): ReactElement {
  return (
    <span
      role="listitem"
      data-parity={props["data-parity"]}
      className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-brand-soft pr-1 pl-2.5 text-xs leading-4 font-medium text-brand"
    >
      <span className="min-w-0 truncate">{props.children}</span>
      <button
        data-usage={props.usage ?? "kit.chip.remove"}
        type="button"
        aria-label={props.removeLabel}
        disabled={props.disabled}
        onClick={props.onRemove}
        className="grid size-5 shrink-0 place-items-center rounded-full border-0 bg-transparent text-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default"
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </span>
  );
}
