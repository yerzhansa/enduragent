import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactElement } from "react";
import type { UsageControlId } from "../../usage-events/control-ids";

function civil(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

function isoWeekday(year: number, month: number, day: number): number {
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function MonthGrid(props: {
  readonly year: number;
  readonly month: number;
  readonly title: string;
  readonly weekdayLabels: readonly string[];
  readonly firstWeekday: number;
  readonly selected: string | null;
  readonly isDisabled: (date: string) => boolean;
  readonly dayLabel: (date: string, selected: boolean) => string;
  readonly onSelect: (date: string) => void;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly disabled?: boolean;
  readonly usage?: {
    readonly previous: UsageControlId;
    readonly next: UsageControlId;
    readonly day: UsageControlId;
  };
}): ReactElement {
  const days = new Date(Date.UTC(props.year, props.month + 1, 0)).getUTCDate();
  const lead = (isoWeekday(props.year, props.month, 1) - props.firstWeekday + 7) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const nav =
    "grid size-6 place-items-center rounded-ctl border-0 bg-transparent p-0 text-ink focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:text-ink-3";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <button
          data-usage={props.usage?.previous ?? "kit.month-grid.previous"}
          type="button"
          className={nav}
          aria-label={props.previousLabel}
          disabled={props.disabled === true || !props.canPrevious}
          onClick={props.onPrevious}
        >
          <ChevronLeft className="size-3.5" aria-hidden="true" />
        </button>
        <span className="flex-1 text-center text-xs leading-4 font-semibold">{props.title}</span>
        <button
          data-usage={props.usage?.next ?? "kit.month-grid.next"}
          type="button"
          className={nav}
          aria-label={props.nextLabel}
          disabled={props.disabled === true || !props.canNext}
          onClick={props.onNext}
        >
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div
        role="group"
        aria-label={props.title}
        className="grid grid-cols-[repeat(7,24px)] justify-between gap-y-0.5"
      >
        {props.weekdayLabels.map((label, index) => (
          <span
            key={`weekday-${index}`}
            aria-hidden="true"
            className="text-center text-xs leading-4 text-ink-2"
          >
            {label}
          </span>
        ))}
        {cells.map((day, index) => {
          if (day === null) return <span key={`empty-${index}`} />;
          const date = civil(props.year, props.month, day);
          const selected = date === props.selected;
          return (
            <button
              data-usage={props.usage?.day ?? "kit.month-grid.day"}
              key={date}
              type="button"
              aria-pressed={selected}
              aria-label={props.dayLabel(date, selected)}
              disabled={props.disabled === true || props.isDisabled(date)}
              onClick={() => props.onSelect(date)}
              className={`size-6 rounded-ctl border-0 p-0 text-xs leading-4 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:text-ink-3 ${
                selected ? "bg-brand font-semibold text-brand-ink" : "bg-transparent text-ink"
              }`}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
