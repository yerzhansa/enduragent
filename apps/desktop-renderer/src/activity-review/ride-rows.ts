import {
  PLAN_CALENDAR_RIDE_ROW_NUMBERS,
  type PlanCalendarRideRow,
  type PlanCalendarRideRowNumber,
} from "@enduragent/coach-contract";

export type RideRowsColumn =
  | { readonly kind: "number"; readonly key: PlanCalendarRideRowNumber }
  | { readonly kind: "type" }
  | { readonly kind: "name" }
  | { readonly kind: "power-zone"; readonly zone: number }
  | { readonly kind: "heart-rate-zone"; readonly zone: number };

export const RIDE_ROWS_SHOWN_FIRST = 10;

const LEAD: readonly PlanCalendarRideRowNumber[] = ["timeS", "avgPowerW", "avgHeartRateBpm"];

export function rideRowsColumnId(column: RideRowsColumn): string {
  switch (column.kind) {
    case "number":
      return column.key;
    case "type":
    case "name":
      return column.kind;
    case "power-zone":
    case "heart-rate-zone":
      return `${column.kind}-${column.zone}`;
  }
}

export function rideRowsColumns(rows: readonly PlanCalendarRideRow[]): RideRowsColumn[] {
  const numbers = PLAN_CALENDAR_RIDE_ROW_NUMBERS.filter((key) =>
    rows.some((row) => row.numbers[key] !== undefined),
  ).map((key): RideRowsColumn => ({ kind: "number", key }));
  const lead = (column: RideRowsColumn): boolean =>
    column.kind === "number" && LEAD.includes(column.key);
  const zones = (kind: "power-zone" | "heart-rate-zone", count: number): RideRowsColumn[] =>
    Array.from({ length: count }, (_, index) => ({ kind, zone: index + 1 }));
  return [
    ...numbers.filter(lead),
    ...(rows.some((row) => row.type !== null) ? [{ kind: "type" } as const] : []),
    ...(rows.some((row) => row.name !== null) ? [{ kind: "name" } as const] : []),
    ...numbers.filter((column) => !lead(column)),
    ...zones("power-zone", Math.max(0, ...rows.map((row) => row.powerZoneS.length))),
    ...zones("heart-rate-zone", Math.max(0, ...rows.map((row) => row.heartRateZoneS.length))),
  ];
}

export function rideRowCalculated(row: PlanCalendarRideRow, column: RideRowsColumn): boolean {
  return column.kind === "number" && (row.calculated as readonly string[]).includes(column.key);
}

export function rideRowsClock(seconds: number, withHours: boolean): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const two = (value: number): string => String(value).padStart(2, "0");
  const minutes = Math.floor((total % 3600) / 60);
  return withHours || hours > 0
    ? `${hours}:${two(minutes)}:${two(total % 60)}`
    : `${minutes}:${two(total % 60)}`;
}
