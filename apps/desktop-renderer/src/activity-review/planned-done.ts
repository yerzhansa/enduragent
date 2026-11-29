import {
  slotAsPlanned,
  type PlanCalendarLapSlot,
  type PlanCalendarRideHeartRate,
  type PlanCalendarLengthDifference,
  type PlanCalendarPlannedDoneRow,
  type PlanCalendarPlannedStep,
  type PlanCalendarRidePlanDetail,
  type PlanCalendarWholeRide,
} from "@enduragent/coach-contract";

export type ComparedDetail = Exclude<PlanCalendarRidePlanDetail, { kind: "not-confirmed" }>;
export type StepsDetail = Extract<PlanCalendarRidePlanDetail, { kind: "steps" }>;
type SlotDone = PlanCalendarLapSlot["done"];
type Done = Extract<SlotDone, { kind: "done" }>;

export type RowLabel =
  | { readonly kind: "step"; readonly step: PlanCalendarPlannedStep }
  | { readonly kind: "reps"; readonly reps: readonly number[] }
  | { readonly kind: "recoveries"; readonly reps: readonly number[] }
  | { readonly kind: "whole" };

export type PlannedCell =
  | { readonly kind: "step"; readonly step: PlanCalendarPlannedStep; readonly seconds: number }
  | { readonly kind: "repeat"; readonly step: PlanCalendarPlannedStep; readonly count: number }
  | { readonly kind: "whole"; readonly seconds: number | null; readonly load: number | null };

export type DoneCell =
  | { readonly kind: "not-done" }
  | {
      readonly kind: "done";
      readonly seconds: number;
      readonly watts: readonly number[];
      readonly work: boolean;
    }
  | {
      readonly kind: "repeat";
      readonly count: number;
      readonly seconds: number;
      readonly watts: number | null;
    }
  | { readonly kind: "whole"; readonly seconds: number | null; readonly load: number | null };

export type DifferenceCell =
  | { readonly kind: "as-planned" }
  | { readonly kind: "not-done" }
  | { readonly kind: "unknown" }
  | {
      readonly kind: "off";
      readonly length: Exclude<PlanCalendarLengthDifference, { kind: "as-planned" }> | null;
      readonly power: { readonly kind: "below" | "above"; readonly watts: number } | null;
    };

export interface PlannedDoneRow {
  readonly key: string;
  readonly label: RowLabel;
  readonly planned: PlannedCell;
  readonly done: DoneCell;
  readonly difference: DifferenceCell;
}

export type UnderLine =
  | "reading"
  | "failed"
  | "one-lap"
  | "no-laps"
  | "laps-dont-match"
  | "no-power-or-heart-rate"
  | "no-heart-rate-zones"
  | "no-power-over-time"
  | "ftp-test"
  | null;

const WORK_PARTS: ReadonlySet<PlanCalendarPlannedStep["part"]> = new Set(["main", "interval"]);

export function isWork(step: PlanCalendarPlannedStep): boolean {
  return WORK_PARTS.has(step.part);
}

function differenceOf(done: SlotDone): DifferenceCell {
  if (done.kind === "not-done") return { kind: "not-done" };
  if (slotAsPlanned(done)) return { kind: "as-planned" };
  return {
    kind: "off",
    length: done.length.kind === "as-planned" ? null : done.length,
    power:
      done.power.kind === "below" || done.power.kind === "above"
        ? { kind: done.power.kind, watts: done.power.watts }
        : null,
  };
}

function doneOf(done: SlotDone, step: PlanCalendarPlannedStep): DoneCell {
  if (done.kind === "not-done") return { kind: "not-done" };
  return {
    kind: "done",
    seconds: done.seconds,
    watts: done.averagePowerW === null ? [] : [done.averagePowerW],
    work: isWork(step),
  };
}

function wholeRow(whole: PlanCalendarWholeRide): PlannedDoneRow {
  const length = whole.length;
  return {
    key: "whole",
    label: { kind: "whole" },
    planned: { kind: "whole", seconds: whole.plannedS, load: whole.plannedLoad },
    done: { kind: "whole", seconds: whole.doneS, load: whole.doneLoad },
    difference:
      length === null
        ? { kind: "unknown" }
        : length.kind === "as-planned"
          ? { kind: "as-planned" }
          : { kind: "off", length, power: null },
  };
}

function averageSeconds(dones: readonly Done[]): number {
  return Math.round(dones.reduce((sum, done) => sum + done.seconds, 0) / dones.length);
}

interface Rep {
  readonly rep: number;
  readonly slot: PlanCalendarLapSlot;
  readonly step: PlanCalendarPlannedStep;
}

function singleRepRow(key: string, rep: Rep, role: "work" | "rest"): PlannedDoneRow {
  return {
    key,
    label:
      role === "work" ? { kind: "reps", reps: [rep.rep] } : { kind: "recoveries", reps: [rep.rep] },
    planned: { kind: "step", step: rep.step, seconds: rep.slot.plannedS },
    done: doneOf(rep.slot.done, rep.step),
    difference: differenceOf(rep.slot.done),
  };
}

function repeatRow(
  key: string,
  row: Extract<PlanCalendarPlannedDoneRow, { kind: "repeat" }>,
  reps: readonly Rep[],
): PlannedDoneRow | null {
  const first = reps[0];
  if (first === undefined) return null;
  if (reps.length === 1) return singleRepRow(key, first, row.role);
  const dones = reps.flatMap(({ slot }) => (slot.done.kind === "done" ? [slot.done] : []));
  if (dones.length !== reps.length) return null;
  const numbers = reps.map(({ rep }) => rep);
  if (row.role === "work") {
    const watts = dones.flatMap((done) =>
      done.averagePowerW === null ? [] : [done.averagePowerW],
    );
    return {
      key,
      label: { kind: "reps", reps: numbers },
      planned: { kind: "step", step: first.step, seconds: first.slot.plannedS },
      done: {
        kind: "done",
        seconds: averageSeconds(dones),
        watts: watts.length === dones.length ? watts : [],
        work: true,
      },
      difference: { kind: "as-planned" },
    };
  }
  return {
    key,
    label: { kind: "recoveries", reps: numbers },
    planned: { kind: "repeat", step: first.step, count: reps.length },
    done: {
      kind: "repeat",
      count: reps.length,
      seconds: averageSeconds(dones),
      watts: row.averagePowerW,
    },
    difference: { kind: "as-planned" },
  };
}

export function plannedDoneRows(detail: ComparedDetail): readonly PlannedDoneRow[] {
  if (
    detail.kind === "no-steps" ||
    detail.kind === "race" ||
    detail.alignedBy.kind === "time" ||
    evidenceOf(detail).kind === "length"
  ) {
    return [wholeRow(detail.whole)];
  }
  const { slots, rows } = detail.alignedBy;
  const stepAt = (index: number) => detail.steps[index];
  const repOf = (rep: number, index: number): Rep | null => {
    const slot = slots[index];
    const step = slot === undefined ? undefined : stepAt(slot.firstStep);
    return slot === undefined || step === undefined ? null : { rep, slot, step };
  };
  const table = rows.flatMap((row, index): PlannedDoneRow[] => {
    const key = `row-${index}`;
    if (row.kind === "repeat") {
      const reps = row.reps.flatMap(({ rep, slot }) => repOf(rep, slot) ?? []);
      const built = reps.length === row.reps.length ? repeatRow(key, row, reps) : null;
      return built === null ? [] : [built];
    }
    const slot = slots[row.slot];
    const step = slot === undefined ? undefined : stepAt(slot.lastStep);
    if (slot === undefined || step === undefined) return [];
    return [
      {
        key,
        label: { kind: "step", step },
        planned: { kind: "step", step, seconds: slot.plannedS },
        done: doneOf(slot.done, step),
        difference: differenceOf(slot.done),
      },
    ];
  });
  return [...table, wholeRow(detail.whole)];
}

function lengthLine(detail: StepsDetail, heartRateBpm: number | null): UnderLine {
  if (detail.whole.doneAveragePowerW !== null) return "no-power-over-time";
  if (heartRateBpm === null) return "no-power-or-heart-rate";
  return ftpTest(detail) ? "ftp-test" : "no-heart-rate-zones";
}

export function underLine(detail: ComparedDetail, heartRateBpm: number | null): UnderLine {
  if (detail.kind === "no-steps" || detail.kind === "race") return null;
  const reason = detail.alignedBy.kind === "time" ? detail.alignedBy.reason : "laps";
  if (reason === "no-file") return null;
  if (reason === "reading") return reason;
  if (evidenceOf(detail).kind === "length") return lengthLine(detail, heartRateBpm);
  return reason === "laps" ? null : reason;
}

export function summaryOnly(detail: ComparedDetail): boolean {
  return (
    detail.kind === "steps" &&
    detail.alignedBy.kind === "time" &&
    detail.alignedBy.reason === "no-file"
  );
}

export type Evidence =
  | { readonly kind: "heart-rate"; readonly heartRate: PlanCalendarRideHeartRate }
  | { readonly kind: "length" }
  | { readonly kind: "steps" };

export function evidenceOf(detail: StepsDetail): Evidence {
  if (detail.heartRate !== null) return { kind: "heart-rate", heartRate: detail.heartRate };
  const chart = detail.alignedBy.chart;
  const powerOverTime = chart.kind === "power" || chart.reason !== "no-power";
  return powerOverTime ? { kind: "steps" } : { kind: "length" };
}

export function showsTargets(detail: PlanCalendarRidePlanDetail): boolean {
  if (detail.kind !== "steps" || evidenceOf(detail).kind !== "steps") return false;
  const aligned = detail.alignedBy;
  if (aligned.kind === "laps") return true;
  return aligned.chart.kind === "power" && aligned.reason !== "reading" && !summaryOnly(detail);
}

export type LapsReadSaid = Exclude<UnderLine, null> | "chart" | "table";

export function lapsReadSaid(
  detail: PlanCalendarRidePlanDetail,
  waitedForLaps: boolean,
  heartRateBpm: number | null,
): LapsReadSaid | null {
  if (detail.kind !== "steps" || evidenceOf(detail).kind === "heart-rate" || summaryOnly(detail)) {
    return null;
  }
  const line = underLine(detail, heartRateBpm);
  if (line === "reading") return line;
  if (!waitedForLaps) return null;
  return line ?? (detail.alignedBy.chart.kind === "power" ? "chart" : "table");
}

export function ftpTest(detail: StepsDetail): boolean {
  return detail.steps.some((step) => step.target.kind === "max");
}
