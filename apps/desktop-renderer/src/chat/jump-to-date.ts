import type {
  ListTimelineDaysRpcParams,
  ListTimelineDaysRpcResult,
} from "@enduragent/coach-contract";
import type { FirstDayOfWeek } from "../calendar/dates";

export interface JumpToDateDay {
  readonly key: string;
  readonly day: number;
  readonly marked: boolean;
  readonly disabled: boolean;
}

export interface JumpToDateMonth {
  readonly month: string;
  readonly leadingDays: number;
  readonly days: readonly JumpToDateDay[];
  readonly today: string;
  readonly previousMonth: string | null;
  readonly nextMonth: string | null;
}

export type JumpToDateView =
  | { readonly open: false }
  | { readonly open: true; readonly status: "loading" | "failed"; readonly month: string | null }
  | {
      readonly open: true;
      readonly status: "ready";
      readonly month: string;
      readonly grid: JumpToDateMonth;
      readonly selected: string | null;
    };

export interface JumpToDatePorts {
  readonly listDays: (request: ListTimelineDaysRpcParams) => Promise<ListTimelineDaysRpcResult>;
  readonly jump: (localDay: string) => void;
  readonly publish: (view: JumpToDateView) => void;
  readonly currentMonth: () => string;
  readonly firstDayOfWeek: () => FirstDayOfWeek;
}

export interface JumpToDateController {
  open(): void;
  close(): void;
  showMonth(month: string): void;
  pick(localDay: string): void;
  dispose(): void;
}

function shiftMonth(month: string, step: 1 | -1): string {
  const [year = 0, index = 1] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, index - 1 + step, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function jumpToDateMonth(
  read: ListTimelineDaysRpcResult,
  firstDayOfWeek: FirstDayOfWeek,
): JumpToDateMonth {
  const [year = 0, index = 1] = read.month.split("-").map(Number);
  const length = new Date(Date.UTC(year, index, 0)).getUTCDate();
  const weekday = new Date(Date.UTC(year, index - 1, 1)).getUTCDay() || 7;
  const marked = new Set(read.days);
  const firstDay = read.firstDay;
  const days = Array.from({ length }, (_, offset) => {
    const key = `${read.month}-${String(offset + 1).padStart(2, "0")}`;
    return {
      key,
      day: offset + 1,
      marked: marked.has(key),
      disabled: firstDay === null || key < firstDay || key > read.today,
    };
  });
  return {
    month: read.month,
    leadingDays: (weekday - firstDayOfWeek + 7) % 7,
    days,
    today: read.today,
    previousMonth:
      firstDay !== null && firstDay.slice(0, 7) < read.month ? shiftMonth(read.month, -1) : null,
    nextMonth: read.today.slice(0, 7) > read.month ? shiftMonth(read.month, 1) : null,
  };
}

export function createJumpToDateController(ports: JumpToDatePorts): JumpToDateController {
  let generation = 0;
  let selected: string | null = null;
  let open = false;

  async function load(month: string, followToday: boolean): Promise<void> {
    generation += 1;
    const owner = generation;
    ports.publish({ open: true, status: "loading", month });
    let read: ListTimelineDaysRpcResult;
    try {
      read = await ports.listDays({ month });
    } catch {
      if (owner === generation) ports.publish({ open: true, status: "failed", month });
      return;
    }
    if (owner !== generation) return;
    const todayMonth = read.today.slice(0, 7);
    if (followToday && todayMonth !== month) {
      await load(todayMonth, false);
      return;
    }
    ports.publish({
      open: true,
      status: "ready",
      month,
      grid: jumpToDateMonth(read, ports.firstDayOfWeek()),
      selected,
    });
  }

  return {
    open() {
      open = true;
      void load(selected?.slice(0, 7) ?? ports.currentMonth(), selected === null);
    },
    close() {
      open = false;
      generation += 1;
      ports.publish({ open: false });
    },
    showMonth(month) {
      if (open) void load(month, false);
    },
    pick(localDay) {
      selected = localDay;
      open = false;
      generation += 1;
      ports.publish({ open: false });
      ports.jump(localDay);
    },
    dispose() {
      open = false;
      generation += 1;
    },
  };
}
