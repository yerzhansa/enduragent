import { ArrowDown, LoaderCircle } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import type { UsageControlId } from "../../usage-events/control-ids";

function withClassName(base: string, className: string | undefined): string {
  return className === undefined ? base : `${base} ${className}`;
}

export type TimelineDividerProps = Omit<ComponentProps<"div">, "children" | "role"> &
  (
    | { readonly variant: "day"; readonly label: string; readonly detail?: never }
    | { readonly variant: "week"; readonly label: string; readonly detail?: string }
  );

export function TimelineDivider({
  variant,
  label,
  detail,
  className,
  ...props
}: TimelineDividerProps) {
  if (variant === "day")
    return (
      <div
        role="separator"
        aria-label={label}
        {...props}
        data-variant="day"
        className={withClassName("flex min-w-0 items-center gap-3", className)}
      >
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
        <span className="text-xs font-medium whitespace-nowrap text-ink-2">{label}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
      </div>
    );
  return (
    <div
      role="separator"
      aria-label={label}
      {...props}
      data-variant="week"
      className={withClassName(
        "flex min-w-0 items-baseline justify-between gap-3 border-t border-line-2 pt-2.5",
        className,
      )}
    >
      <span className="min-w-0 text-xs font-semibold tracking-wide text-ink-2 uppercase [overflow-wrap:anywhere]">
        {label}
      </span>
      {detail === undefined ? null : (
        <span className="min-w-0 text-right text-xs text-ink-2 [overflow-wrap:anywhere]">
          {detail}
        </span>
      )}
    </div>
  );
}

export type TimelineStatusState =
  | { readonly kind: "loading"; readonly label: string }
  | {
      readonly kind: "failed";
      readonly label: string;
      readonly retryLabel: string;
      readonly onRetry: () => void;
      readonly usage?: UsageControlId;
    }
  | { readonly kind: "start"; readonly title: string; readonly date: string };

export function TimelineStatus({
  state,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children" | "role"> & { readonly state: TimelineStatusState }) {
  const rowClasses = "flex min-w-0 items-center justify-center text-xs text-ink-2";
  return (
    <div role="status" {...props} data-state={state.kind} className={className}>
      {state.kind === "loading" ? (
        <div className={`${rowClasses} gap-2`}>
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
          />
          <span>{state.label}</span>
        </div>
      ) : state.kind === "failed" ? (
        <div className={`${rowClasses} flex-wrap gap-2.5`}>
          <span>{state.label}</span>
          <button
            data-usage={state.usage ?? "kit.timeline.retry"}
            type="button"
            onClick={state.onRetry}
            className="inline-flex h-ctl-sm shrink-0 items-center justify-center rounded-ctl border border-input bg-surface px-ctl-px-sm text-xs font-medium whitespace-nowrap text-ink transition-colors hover:bg-muted motion-reduce:transition-none"
          >
            {state.retryLabel}
          </button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col items-center gap-1 py-2 text-center">
          <span className="text-sm font-semibold text-ink">{state.title}</span>
          <span className="text-xs text-ink-2">{state.date}</span>
        </div>
      )}
    </div>
  );
}

export function FloatingPillButton({
  icon = <ArrowDown aria-hidden="true" className="size-4 shrink-0" />,
  type = "button",
  className,
  children,
  ...props
}: ComponentProps<"button"> & { readonly icon?: ReactNode }) {
  return (
    <button
      type={type}
      {...props}
      data-slot="floating-pill-button"
      className={withClassName(
        "inline-flex h-ctl shrink-0 items-center justify-center gap-2 rounded-full border border-input bg-surface px-ctl-px text-sm font-medium whitespace-nowrap text-ink shadow-elev-2 transition-colors hover:bg-muted motion-reduce:transition-none",
        className,
      )}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

export type ReceiptTone = "neutral" | "success" | "warning" | "danger";

const receiptDots = {
  neutral: "bg-ink-3",
  success: "bg-ok",
  warning: "bg-warn",
  danger: "bg-danger",
} satisfies Record<ReceiptTone, string>;

export function ReceiptRow({
  tone = "success",
  className,
  children,
  ...props
}: ComponentProps<"p"> & { readonly tone?: ReceiptTone }) {
  return (
    <p
      {...props}
      data-tone={tone}
      className={withClassName(
        "m-0 flex min-w-0 items-center gap-2 text-sm text-ink-2 [overflow-wrap:anywhere]",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={`block size-1.75 shrink-0 rounded-full ${receiptDots[tone]}`}
      />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
