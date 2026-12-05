import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";

function withClassName(base: string, className: string | undefined): string {
  return className === undefined ? base : `${base} ${className}`;
}

const iconButtonClasses =
  "grid size-ctl shrink-0 place-items-center rounded-ctl text-ink-2 transition-colors hover:bg-muted hover:text-ink disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none";

export type FindBarProps = Omit<ComponentProps<"div">, "children" | "role" | "onChange"> & {
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly placeholder?: string;
  readonly count?: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly navigationDisabled?: boolean;
  readonly doneLabel: string;
  readonly onDone: () => void;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly autoFocus?: boolean;
};

export function FindBar({
  label,
  value,
  onValueChange,
  placeholder,
  count,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  navigationDisabled = false,
  doneLabel,
  onDone,
  inputRef,
  autoFocus,
  onKeyDown,
  className,
  ...props
}: FindBarProps) {
  function handleBarKey(event: KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== "Escape") return;
    event.preventDefault();
    onDone();
  }

  function handleFieldKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || navigationDisabled) return;
    event.preventDefault();
    if (event.shiftKey) onPrevious();
    else onNext();
  }

  return (
    <div
      role="search"
      {...props}
      onKeyDown={handleBarKey}
      data-slot="find-bar"
      className={withClassName(
        "flex h-13 min-w-0 shrink-0 items-center gap-2 border-b border-line bg-surface-2 px-6",
        className,
      )}
    >
      <label className="flex h-ctl max-w-[420px] min-w-0 flex-1 items-center gap-2 rounded-ctl border border-input bg-surface px-2.5 text-ink-2 focus-within:border-brand focus-within:ring-1 focus-within:ring-brand focus-within:ring-inset">
        <Search aria-hidden="true" className="size-3.5 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          aria-label={label}
          value={value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          enterKeyHint="search"
          spellCheck={false}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={handleFieldKey}
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-ink placeholder:text-ink-2 focus-visible:outline-none"
        />
      </label>
      <span role="status" className="text-xs whitespace-nowrap text-ink-2 tabular-nums">
        {count}
      </span>
      <button
        type="button"
        aria-label={previousLabel}
        disabled={navigationDisabled}
        onClick={onPrevious}
        className={iconButtonClasses}
      >
        <ChevronUp aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        aria-label={nextLabel}
        disabled={navigationDisabled}
        onClick={onNext}
        className={iconButtonClasses}
      >
        <ChevronDown aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        onClick={onDone}
        className="ml-auto inline-flex h-ctl shrink-0 items-center justify-center rounded-ctl border border-input bg-surface px-ctl-px text-sm font-medium whitespace-nowrap text-ink transition-colors hover:bg-muted motion-reduce:transition-none"
      >
        {doneLabel}
      </button>
    </div>
  );
}

export type MonthGridDay = {
  readonly key: string;
  readonly label: string;
  readonly accessibleLabel: string;
  readonly marked?: boolean;
  readonly disabled?: boolean;
};

export type MonthGridProps = Omit<ComponentProps<"div">, "children" | "title" | "onSelect"> & {
  readonly title: string;
  readonly weekdays: readonly string[];
  readonly leadingDays: number;
  readonly days: readonly MonthGridDay[];
  readonly selectedKey?: string;
  readonly todayKey?: string;
  readonly onSelect: (key: string) => void;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly onPrevious?: () => void;
  readonly onNext?: () => void;
  readonly footer?: ReactNode;
};

const WEEK = 7;

const gridKeySteps: ReadonlyMap<string, (column: number) => number> = new Map([
  ["ArrowLeft", () => -1],
  ["ArrowRight", () => 1],
  ["ArrowUp", () => -WEEK],
  ["ArrowDown", () => WEEK],
  ["Home", (column: number) => -column],
  ["End", (column: number) => WEEK - 1 - column],
]);

function weekRows<Cell>(cells: readonly Cell[]): Cell[][] {
  const rows: Cell[][] = [];
  for (let start = 0; start < cells.length; start += WEEK)
    rows.push(cells.slice(start, start + WEEK));
  return rows;
}

function dayClasses(day: MonthGridDay, selected: boolean, today: boolean): string {
  const tone =
    day.disabled === true
      ? "cursor-default text-ink-3"
      : selected
        ? "bg-brand-soft font-semibold text-ink"
        : "text-ink hover:bg-muted";
  return `flex h-9 w-full flex-col items-center justify-center gap-0.5 rounded-ctl border p-0 text-sm transition-colors motion-reduce:transition-none ${today ? "border-brand" : "border-transparent"} ${tone}`;
}

export function MonthGrid({
  title,
  weekdays,
  leadingDays,
  days,
  selectedKey,
  todayKey,
  onSelect,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  footer,
  className,
  ...props
}: MonthGridProps) {
  const titleId = useId();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [focusKey, setFocusKey] = useState<string>();
  const keys = days.map((day) => day.key);
  const tabKey =
    [focusKey, selectedKey, todayKey].find((key) => key !== undefined && keys.includes(key)) ??
    days.find((day) => day.disabled !== true)?.key ??
    keys[0];
  const blanks = Math.max(0, Math.min(WEEK - 1, Math.trunc(leadingDays)));
  const cells: (MonthGridDay | null)[] = [...Array<null>(blanks).fill(null), ...days];
  while (cells.length % WEEK !== 0) cells.push(null);

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = gridKeySteps.get(event.key);
    if (step === undefined) return;
    event.preventDefault();
    const target = Math.max(0, Math.min(days.length - 1, index + step((blanks + index) % WEEK)));
    const key = keys[target];
    if (key === undefined) return;
    setFocusKey(key);
    buttons.current.get(key)?.focus();
  }

  return (
    <div
      {...props}
      data-slot="month-grid"
      className={withClassName("grid min-w-0 gap-2.5", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={previousLabel}
          disabled={onPrevious === undefined}
          onClick={onPrevious}
          className={iconButtonClasses}
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
        </button>
        <span id={titleId} aria-live="polite" className="text-sm font-semibold text-ink">
          {title}
        </span>
        <button
          type="button"
          aria-label={nextLabel}
          disabled={onNext === undefined}
          onClick={onNext}
          className={iconButtonClasses}
        >
          <ChevronRight aria-hidden="true" className="size-4" />
        </button>
      </div>
      <div role="grid" aria-labelledby={titleId} className="grid gap-0.5">
        <div role="row" className="grid grid-cols-7 gap-0.5">
          {weekdays.map((weekday, column) => (
            <span key={column} role="columnheader" className="text-center text-xs text-ink-2">
              {weekday}
            </span>
          ))}
        </div>
        {weekRows(cells).map((row, rowIndex) => (
          <div key={rowIndex} role="row" className="grid grid-cols-7 gap-0.5">
            {row.map((day, column) => {
              if (day === null) return <div key={`blank-${column}`} role="gridcell" />;
              const index = rowIndex * WEEK + column - blanks;
              const selected = day.key === selectedKey;
              const today = day.key === todayKey;
              return (
                <div key={day.key} role="gridcell" aria-selected={selected}>
                  <button
                    ref={(element) => {
                      if (element === null) buttons.current.delete(day.key);
                      else buttons.current.set(day.key, element);
                    }}
                    type="button"
                    tabIndex={day.key === tabKey ? 0 : -1}
                    aria-label={day.accessibleLabel}
                    aria-current={today ? "date" : undefined}
                    aria-disabled={day.disabled === true ? true : undefined}
                    data-selected={selected ? "" : undefined}
                    onClick={() => {
                      setFocusKey(day.key);
                      if (day.disabled !== true) onSelect(day.key);
                    }}
                    onKeyDown={(event) => moveFocus(event, index)}
                    className={dayClasses(day, selected, today)}
                  >
                    <span aria-hidden="true">{day.label}</span>
                    <span
                      aria-hidden="true"
                      className={`block size-1 rounded-full ${day.marked === true ? "bg-brand" : ""}`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {footer === undefined ? null : (
        <p className="m-0 border-t border-line pt-2 text-xs text-ink-2">{footer}</p>
      )}
    </div>
  );
}
