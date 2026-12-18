import { useState, type ComponentProps, type ReactElement, type ReactNode } from "react";

function withClassName(base: string, className: string | undefined): string {
  return className === undefined ? base : `${base} ${className}`;
}

export type FactItem = {
  readonly id: string;
  readonly label: ReactNode;
  readonly value?: ReactNode;
};

function hasValue(fact: FactItem): boolean {
  return (
    fact.value !== undefined && fact.value !== null && fact.value !== false && fact.value !== ""
  );
}

export function FactsRow({
  facts,
  className,
  ...props
}: Omit<ComponentProps<"dl">, "children"> & { readonly facts: readonly FactItem[] }) {
  const shown = facts.filter(hasValue);
  if (shown.length === 0) return null;
  return (
    <dl
      {...props}
      data-slot="facts-row"
      className={withClassName(
        "m-0 grid min-w-0 auto-cols-[minmax(0,1fr)] grid-flow-col gap-3 border-y border-line py-3",
        className,
      )}
    >
      {shown.map((fact) => (
        <div key={fact.id} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-ink-2 [overflow-wrap:anywhere]">{fact.label}</dt>
          <dd className="m-0 text-sm font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type CardAction = {
  readonly id: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly emphasis?: "primary" | "secondary";
  readonly disabled?: boolean;
  readonly expanded?: boolean;
  readonly describedBy?: string;
};

const actionEmphasis = {
  primary:
    "border-primary bg-primary text-primary-foreground hover:bg-[color-mix(in_srgb,var(--primary)_88%,var(--background))]",
  secondary: "border-input bg-surface text-ink hover:bg-muted",
} satisfies Record<NonNullable<CardAction["emphasis"]>, string>;

function FocusKeepingButton({ action }: { readonly action: CardAction }): ReactElement {
  const [focused, setFocused] = useState(false);
  const off = action.disabled === true;
  const held = off && focused;
  return (
    <button
      type="button"
      disabled={off && !held}
      aria-disabled={held ? true : undefined}
      aria-expanded={action.expanded}
      aria-describedby={action.describedBy}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onClick={off ? undefined : action.onClick}
      data-emphasis={action.emphasis ?? "secondary"}
      className={`inline-flex h-ctl shrink-0 items-center justify-center rounded-ctl border px-ctl-px text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-64 aria-disabled:pointer-events-none aria-disabled:opacity-64 motion-reduce:transition-none ${actionEmphasis[action.emphasis ?? "secondary"]}`}
    >
      {action.label}
    </button>
  );
}

export function ActionRow({
  actions,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children"> & { readonly actions: readonly CardAction[] }) {
  if (actions.length === 0) return null;
  return (
    <div
      {...props}
      data-slot="action-row"
      className={withClassName("flex min-w-0 flex-wrap gap-2 pt-1", className)}
    >
      {actions.map((action) => (
        <FocusKeepingButton key={action.id} action={action} />
      ))}
    </div>
  );
}
