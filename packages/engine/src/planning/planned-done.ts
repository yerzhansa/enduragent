import {
  PLAN_CALENDAR_SERIES_POINTS,
  planWorkoutContentSeconds,
  slotAsPlanned,
  type PlanCalendarLapSlot,
  type PlanCalendarLengthDifference,
  type PlanCalendarPlannedDoneRow,
  type PlanCalendarPlannedStep,
  type PlanCalendarPlannedWatts,
  type PlanCalendarPowerDifference,
  type PlanCalendarRaceRole,
  type PlanCalendarRideAlignment,
  type PlanCalendarRideChart,
  type PlanCalendarRideHeartRate,
  type PlanCalendarRidePlanDetail,
  type PlanCalendarWholeRide,
  type PlanWorkoutContent,
  type PlanWorkoutStep,
  type PlanWorkoutTarget,
} from "@enduragent/coach-contract";
import { SAMPLE_SECONDS } from "./ftp-history.js";
import { racePower } from "./race-power.js";

export interface RideLap {
  readonly startS: number;
  readonly elapsedS: number;
  readonly timerS: number;
}

export type RideLaps =
  | { readonly kind: "reading" }
  | { readonly kind: "failed" }
  | { readonly kind: "no-file"; readonly readAtMs: number | null }
  | {
      readonly kind: "read";
      readonly laps: readonly RideLap[];
      readonly readAtMs: number | null;
    };

export interface RideSample {
  readonly offsetS: number;
  readonly power: number | null;
  readonly heartRate: number | null;
}

export interface RidePlanInput {
  readonly planWorkoutId: string;
  readonly plannedS: number | null;
  readonly race: PlanCalendarRaceRole | null;
  readonly content: PlanWorkoutContent | undefined;
  readonly ftpWatts: number | null;
  readonly ride: {
    readonly seconds: number | null;
    readonly load: number | null;
    readonly averagePowerW: number | null;
  };
  readonly laps: RideLaps;
  readonly samples: readonly RideSample[] | null;
  readonly heartRateZoneSeconds: readonly number[] | null;
}

export type RidePlanDetail = Exclude<PlanCalendarRidePlanDetail, { kind: "not-confirmed" }>;

interface ExpandedStep {
  readonly step: PlanCalendarPlannedStep;
  readonly repeat: {
    readonly block: number;
    readonly rep: number;
    readonly role: "work" | "rest";
  } | null;
}

interface PlannedSlot {
  readonly firstStep: number;
  readonly lastStep: number;
  readonly plannedS: number;
  readonly label: ExpandedStep;
}

interface LapWindow extends PlannedSlot {
  readonly lap: RideLap;
}

interface LapReading {
  readonly ridden: readonly LapWindow[];
  readonly notReached: readonly PlannedSlot[];
}

interface ChartWindow {
  readonly firstStep: number;
  readonly lastStep: number;
  readonly seconds: number;
  readonly samples: readonly RideSample[];
}

interface Rep {
  readonly rep: number;
  readonly slot: number;
  readonly done: PlanCalendarLapSlot["done"];
}

const LENGTH_TOLERANCE_S = 30;
const LENGTH_TOLERANCE_SHARE = 0.05;
const LONGEST_LAP_SHARE = 1.5;
const LAPS_TOTAL_SHARE = 0.25;
const SAME_LENGTH_LAPS = 3;
const SAME_LENGTH_TOLERANCE_S = 4;
const STEADY_TOLERANCE = 0.05;
const BAND_TOLERANCE = 0.02;
const MAX_WATTS = 20_000;
const MAX_BPM = 500;
const WORK_PARTS: ReadonlySet<PlanWorkoutStep["part"]> = new Set(["main", "interval"]);
const HEART_RATE_ZONES: Readonly<
  Record<PlanWorkoutContent["zone"], readonly [number, number] | null>
> = {
  recovery: [1, 1],
  endurance: [2, 2],
  "sweet-spot": [3, 4],
  "ftp-test": null,
};

function wattsAt(ftpWatts: number, percent: number): number {
  return Math.round((ftpWatts * percent) / 100);
}

function plannedWatts(
  target: PlanWorkoutTarget,
  ftpWatts: number,
): PlanCalendarPlannedWatts | null {
  switch (target.kind) {
    case "steady":
      return { kind: "steady", watts: wattsAt(ftpWatts, target.percent) };
    case "range":
      return {
        kind: "range",
        low: wattsAt(ftpWatts, target.low),
        high: wattsAt(ftpWatts, target.high),
      };
    case "ramp":
      return {
        kind: "ramp",
        from: wattsAt(ftpWatts, target.from),
        to: wattsAt(ftpWatts, target.to),
      };
    case "max":
      return null;
  }
}

function edges(watts: PlanCalendarPlannedWatts): readonly [number, number, number] {
  switch (watts.kind) {
    case "steady":
      return [watts.watts, watts.watts, STEADY_TOLERANCE];
    case "range":
      return [watts.low, watts.high, BAND_TOLERANCE];
    case "ramp":
      return [Math.min(watts.from, watts.to), Math.max(watts.from, watts.to), BAND_TOLERANCE];
  }
}

function expandedSteps(content: PlanWorkoutContent, ftpWatts: number | null): ExpandedStep[] {
  const expanded: ExpandedStep[] = [];
  let startS = 0;
  const push = (step: PlanWorkoutStep, repeat: ExpandedStep["repeat"]): void => {
    const watts = ftpWatts === null ? null : plannedWatts(step.target, ftpWatts);
    expanded.push({ step: { ...step, startS, watts }, repeat });
    startS += step.seconds;
  };
  for (const [block, entry] of content.blocks.entries()) {
    if (entry.kind === "step") {
      push(entry.step, null);
      continue;
    }
    for (let rep = 1; rep <= entry.times; rep += 1) {
      push(entry.steps[0], { block, rep, role: "work" });
      push(entry.steps[1], { block, rep, role: "rest" });
    }
  }
  return expanded;
}

function lengthDifference(plannedS: number, doneS: number): PlanCalendarLengthDifference {
  const gap = doneS - plannedS;
  const tolerance = Math.max(LENGTH_TOLERANCE_S, plannedS * LENGTH_TOLERANCE_SHARE);
  if (Math.abs(gap) <= tolerance) return { kind: "as-planned" };
  return { kind: gap < 0 ? "short" : "long", seconds: Math.abs(gap) };
}

function powerDifference(
  step: PlanCalendarPlannedStep,
  averagePowerW: number | null,
): PlanCalendarPowerDifference {
  if (!WORK_PARTS.has(step.part) || step.watts === null || averagePowerW === null) {
    return { kind: "not-judged" };
  }
  const [low, high, tolerance] = edges(step.watts);
  if (averagePowerW < low * (1 - tolerance)) return { kind: "below", watts: low - averagePowerW };
  if (averagePowerW > high * (1 + tolerance)) return { kind: "above", watts: averagePowerW - high };
  return { kind: "in-band" };
}

function firstAtOrAfter(samples: readonly RideSample[], offsetS: number): number {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const sample = samples[middle];
    if (sample !== undefined && sample.offsetS < offsetS) low = middle + 1;
    else high = middle;
  }
  return low;
}

function samplesIn(samples: readonly RideSample[], fromS: number, toS: number): RideSample[] {
  return samples.slice(firstAtOrAfter(samples, fromS), firstAtOrAfter(samples, toS));
}

function rounded(value: number | null, max: number): number | null {
  return value === null ? null : Math.min(max, Math.max(0, Math.round(value)));
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function mean(values: readonly (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return known.length === 0 ? null : sum(known) / known.length;
}

function lapSeconds(lap: RideLap): number {
  return Math.round(lap.timerS);
}

function oneToOne(steps: readonly ExpandedStep[]): PlannedSlot[] {
  return steps.map((label, index) => ({
    firstStep: index,
    lastStep: index,
    plannedS: label.step.seconds,
    label,
  }));
}

interface Fold {
  readonly slots: PlannedSlot[];
  readonly restS: number;
  readonly foldS: number;
}

function folded(steps: readonly ExpandedStep[]): Fold | null {
  const rest = steps.at(-2);
  const coolDown = steps.at(-1);
  if (rest?.repeat?.role !== "rest" || coolDown?.step.part !== "cool-down") return null;
  const index = steps.length - 2;
  const foldS = rest.step.seconds + coolDown.step.seconds;
  return {
    slots: [
      ...oneToOne(steps).slice(0, index),
      { firstStep: index, lastStep: index + 1, plannedS: foldS, label: coolDown },
    ],
    restS: rest.step.seconds,
    foldS,
  };
}

function readingsOf(steps: readonly ExpandedStep[], laps: readonly RideLap[]): PlannedSlot[][] {
  const fold = folded(steps);
  const last = laps.at(-1);
  if (fold === null || last === undefined || laps.length < fold.slots.length) {
    return [oneToOne(steps)];
  }
  if (laps.length > fold.slots.length) return [oneToOne(steps), fold.slots];
  const lastS = lapSeconds(last);
  const stoppedAfterRest = Math.abs(lastS - fold.restS) < Math.abs(lastS - fold.foldS);
  return [stoppedAfterRest ? oneToOne(steps) : fold.slots];
}

function asPlanned(plannedS: number, doneS: number): boolean {
  return lengthDifference(plannedS, doneS).kind === "as-planned";
}

function sameLengthOffPlan(ridden: readonly LapWindow[], laps: readonly RideLap[]): boolean {
  if (laps.length < SAME_LENGTH_LAPS) return false;
  const body = laps.slice(0, -1).map(lapSeconds);
  const shortestS = body.reduce((shortest, seconds) => Math.min(shortest, seconds));
  const longestS = body.reduce((longest, seconds) => Math.max(longest, seconds));
  if (longestS - shortestS > SAME_LENGTH_TOLERANCE_S) return false;
  return body.some((seconds, index) => {
    const window = ridden[index];
    return window === undefined || !asPlanned(window.plannedS, seconds);
  });
}

function fitted(slots: readonly PlannedSlot[], laps: readonly RideLap[]): LapReading | null {
  const ridden: LapWindow[] = [];
  for (const [index, slot] of slots.entries()) {
    const lap = laps[index];
    if (lap === undefined) break;
    ridden.push({ ...slot, lap });
  }
  const notReached = slots.slice(ridden.length);
  const last = ridden.at(-1);
  if (last === undefined) return null;
  if (ridden.some(({ lap, plannedS }) => lapSeconds(lap) > plannedS * LONGEST_LAP_SHARE)) {
    return null;
  }
  const doneS = sum(ridden.map(({ lap }) => lapSeconds(lap)));
  const stoppedEarly = notReached.length > 0;
  const wholePlanS = sum(slots.map((slot) => slot.plannedS));
  if (stoppedEarly && lengthDifference(wholePlanS, doneS).kind !== "short") return null;
  const lastShortS = stoppedEarly ? Math.max(0, last.plannedS - lapSeconds(last.lap)) : 0;
  const plannedS = sum(ridden.map((window) => window.plannedS)) - lastShortS;
  if (Math.abs(doneS - plannedS) > plannedS * LAPS_TOTAL_SHARE) return null;
  const extraLaps = laps.length > slots.length;
  if (extraLaps && !asPlanned(plannedS, doneS)) return null;
  if (sameLengthOffPlan(ridden, laps)) return null;
  return { ridden, notReached };
}

function asPlannedFrom(
  steps: readonly ExpandedStep[],
  laps: readonly RideLap[],
  firstStep: number,
): number {
  return laps.filter((lap, index) => {
    const step = steps[firstStep + index];
    return step !== undefined && asPlanned(step.step.seconds, lapSeconds(lap));
  }).length;
}

function missedFirstPress(steps: readonly ExpandedStep[], laps: readonly RideLap[]): boolean {
  const [first, second] = steps;
  const [lap, ...later] = laps;
  if (first === undefined || second === undefined || lap === undefined) return false;
  if (laps.length >= steps.length) return false;
  const firstS = lapSeconds(lap);
  const covers =
    !asPlanned(first.step.seconds, firstS) &&
    asPlanned(first.step.seconds + second.step.seconds, firstS);
  return covers && asPlannedFrom(steps, later, 2) > asPlannedFrom(steps, later, 1);
}

function lapReading(steps: readonly ExpandedStep[], laps: readonly RideLap[]): LapReading | null {
  if (missedFirstPress(steps, laps)) return null;
  for (const slots of readingsOf(steps, laps)) {
    const reading = fitted(slots, laps);
    if (reading !== null) return reading;
  }
  return null;
}

interface Placed {
  readonly window: PlannedSlot;
  readonly done: PlanCalendarLapSlot["done"];
}

function placedOf(window: LapWindow, samples: readonly RideSample[] | null): Placed {
  const seconds = lapSeconds(window.lap);
  if (seconds <= 0) return { window, done: { kind: "not-done" } };
  const inLap =
    samples === null
      ? []
      : samplesIn(samples, window.lap.startS, window.lap.startS + window.lap.elapsedS);
  const averagePowerW = rounded(mean(inLap.map((sample) => sample.power)), MAX_WATTS);
  return {
    window,
    done: {
      kind: "done",
      seconds,
      averagePowerW,
      averageHeartRateBpm: rounded(mean(inLap.map((sample) => sample.heartRate)), MAX_BPM),
      length: lengthDifference(window.plannedS, seconds),
      power: powerDifference(window.label.step, averagePowerW),
    },
  };
}

function repsAveragePowerW(reps: readonly Rep[]): number | null {
  let seconds = 0;
  let work = 0;
  for (const { done } of reps) {
    if (done.kind !== "done" || done.averagePowerW === null) continue;
    seconds += done.seconds;
    work += done.seconds * done.averagePowerW;
  }
  return seconds === 0 ? null : Math.round(work / seconds);
}

function repeatRow(role: "work" | "rest", reps: readonly Rep[]): PlanCalendarPlannedDoneRow {
  return {
    kind: "repeat",
    role,
    reps: reps.map(({ rep, slot }) => ({ rep, slot })),
    averagePowerW: repsAveragePowerW(reps),
  };
}

function workRows(reps: readonly Rep[]): PlanCalendarPlannedDoneRow[] {
  const runs: Rep[][] = [];
  for (const rep of reps) {
    const run = runs.at(-1);
    const previous = run?.at(-1);
    const joins = previous !== undefined && slotAsPlanned(previous.done) && slotAsPlanned(rep.done);
    if (run !== undefined && joins) run.push(rep);
    else runs.push([rep]);
  }
  return runs.map((run) => repeatRow("work", run));
}

function restRows(reps: readonly Rep[]): PlanCalendarPlannedDoneRow[] {
  const shared = reps.filter((rep) => slotAsPlanned(rep.done));
  const groups = [
    ...(shared.length === 0 ? [] : [shared]),
    ...reps.filter((rep) => !slotAsPlanned(rep.done)).map((rep) => [rep]),
  ];
  const firstRep = (group: readonly Rep[]): number => Math.min(...group.map(({ rep }) => rep));
  return groups
    .sort((left, right) => firstRep(left) - firstRep(right))
    .map((group) => repeatRow("rest", group));
}

interface Block {
  readonly index: number;
  readonly work: Rep[];
  readonly rest: Rep[];
}

function rowsOf(placed: readonly Placed[]): PlanCalendarPlannedDoneRow[] {
  const rows: PlanCalendarPlannedDoneRow[] = [];
  let block: Block | null = null;
  for (const [slot, { window, done }] of placed.entries()) {
    const repeat = window.firstStep === window.lastStep ? window.label.repeat : null;
    if (block !== null && block.index !== repeat?.block) {
      rows.push(...workRows(block.work), ...restRows(block.rest));
      block = null;
    }
    if (repeat === null) {
      rows.push({ kind: "step", slot });
      continue;
    }
    block ??= { index: repeat.block, work: [], rest: [] };
    block[repeat.role].push({ rep: repeat.rep, slot, done });
  }
  if (block !== null) rows.push(...workRows(block.work), ...restRows(block.rest));
  return rows;
}

function chartOf(
  ftpWatts: number | null,
  samples: readonly RideSample[] | null,
  windowsFor: (samples: readonly RideSample[]) => readonly ChartWindow[],
): PlanCalendarRideChart {
  if (samples === null || samples.every((sample) => sample.power === null)) {
    return { kind: "none", reason: "no-power" };
  }
  if (ftpWatts === null) return { kind: "none", reason: "no-ftp" };
  const windows = windowsFor(samples);
  if (windows.length > PLAN_CALENDAR_SERIES_POINTS) {
    return { kind: "none", reason: "too-many-steps" };
  }
  const total = sum(windows.map((window) => window.seconds));
  const budget = Math.max(1, PLAN_CALENDAR_SERIES_POINTS - windows.length);
  const width = Math.max(SAMPLE_SECONDS, Math.ceil(total / budget));
  return {
    kind: "power",
    segments: windows.map((window) => {
      const points: [number, number | null][] = [];
      for (let offset = 0; offset < window.seconds; offset += width) {
        const end = Math.min(offset + width, window.seconds);
        const bucket = samplesIn(window.samples, offset, end);
        points.push([offset, rounded(mean(bucket.map((sample) => sample.power)), MAX_WATTS)]);
      }
      return { firstStep: window.firstStep, lastStep: window.lastStep, points };
    }),
  };
}

function shifted(samples: readonly RideSample[], fromS: number, toS: number): RideSample[] {
  return samplesIn(samples, fromS, toS).map((sample) => ({
    ...sample,
    offsetS: sample.offsetS - fromS,
  }));
}

function timeWindows(
  steps: readonly ExpandedStep[],
  samples: readonly RideSample[],
): ChartWindow[] {
  const endS = (samples.at(-1)?.offsetS ?? 0) + SAMPLE_SECONDS;
  return steps.map(({ step }, index) => {
    const seconds = Math.max(0, Math.min(step.seconds, endS - step.startS));
    return {
      firstStep: index,
      lastStep: index,
      seconds,
      samples: shifted(samples, step.startS, step.startS + seconds),
    };
  });
}

interface SampleGap {
  readonly sample: RideSample | null;
  seconds: number;
}

function movingSamples(samples: readonly RideSample[], lap: RideLap): RideSample[] {
  const endS = lap.startS + lap.elapsedS;
  const inLap = samplesIn(samples, lap.startS, endS);
  const gaps: SampleGap[] = [
    ...inLap.map((sample, index) => ({
      sample,
      seconds: sample.offsetS - (inLap[index - 1]?.offsetS ?? lap.startS),
    })),
    { sample: null, seconds: endS - (inLap.at(-1)?.offsetS ?? lap.startS) },
  ];
  let pauseS = Math.max(0, lap.elapsedS - lap.timerS);
  for (const gap of [...gaps].sort((left, right) => right.seconds - left.seconds)) {
    const taken = Math.min(pauseS, gap.seconds);
    gap.seconds -= taken;
    pauseS -= taken;
  }
  let movingS = 0;
  return gaps.flatMap(({ sample, seconds }) => {
    movingS += seconds;
    return sample === null ? [] : [{ ...sample, offsetS: movingS }];
  });
}

function lapWindows(ridden: readonly LapWindow[], samples: readonly RideSample[]): ChartWindow[] {
  return ridden.map((window) => ({
    firstStep: window.firstStep,
    lastStep: window.lastStep,
    seconds: Math.min(lapSeconds(window.lap), window.plannedS),
    samples: movingSamples(samples, window.lap),
  }));
}

function timeReason(
  laps: RideLaps,
): Extract<PlanCalendarRideAlignment, { kind: "time" }>["reason"] {
  if (laps.kind !== "read") return laps.kind;
  if (laps.laps.length === 0) return "no-laps";
  return laps.laps.length === 1 ? "one-lap" : "laps-dont-match";
}

function alignmentOf(
  steps: readonly ExpandedStep[],
  input: RidePlanInput,
): PlanCalendarRideAlignment {
  const laps = input.laps.kind === "read" ? input.laps.laps : [];
  const reading = laps.length === 0 ? null : lapReading(steps, laps);
  if (reading === null) {
    return {
      kind: "time",
      reason: timeReason(input.laps),
      chart: chartOf(input.ftpWatts, input.samples, (samples) => timeWindows(steps, samples)),
    };
  }
  const placed = [
    ...reading.ridden.map((window) => placedOf(window, input.samples)),
    ...reading.notReached.map((window): Placed => ({ window, done: { kind: "not-done" } })),
  ];
  return {
    kind: "laps",
    slots: placed.map(({ window, done }) => ({
      firstStep: window.firstStep,
      lastStep: window.lastStep,
      plannedS: window.plannedS,
      done,
    })),
    rows: rowsOf(placed),
    chart: chartOf(input.ftpWatts, input.samples, (samples) => lapWindows(reading.ridden, samples)),
  };
}

function heartRateOf(
  input: RidePlanInput,
  zone: PlanWorkoutContent["zone"],
): PlanCalendarRideHeartRate | null {
  const zones = input.heartRateZoneSeconds;
  const powered =
    input.ride.averagePowerW !== null ||
    (input.samples ?? []).some((sample) => sample.power !== null);
  const range = HEART_RATE_ZONES[zone];
  if (zones === null || powered || range === null) return null;
  const [fromZone, toZone] = range;
  const total = zones.reduce((sum, seconds) => sum + seconds, 0);
  if (zones.length < toZone || total <= 0) return null;
  const inZone = zones.slice(fromZone - 1, toZone).reduce((sum, seconds) => sum + seconds, 0);
  return { fromZone, toZone, percent: Math.round((inZone / total) * 100) };
}

function wholeOf(
  plannedS: number | null,
  plannedLoad: number | null,
  ride: RidePlanInput["ride"],
): PlanCalendarWholeRide {
  return {
    plannedS,
    plannedLoad,
    doneS: ride.seconds,
    doneLoad: ride.load,
    doneAveragePowerW: ride.averagePowerW,
    length:
      plannedS === null || ride.seconds === null ? null : lengthDifference(plannedS, ride.seconds),
  };
}

export function ridePlanDetail(input: RidePlanInput): RidePlanDetail {
  const content = input.content;
  if (input.race !== null) {
    return {
      kind: "race",
      planWorkoutId: input.planWorkoutId,
      role: input.race,
      whole: wholeOf(input.plannedS, null, input.ride),
      power: racePower(input.samples, input.ftpWatts),
    };
  }
  if (content === undefined) {
    return {
      kind: "no-steps",
      planWorkoutId: input.planWorkoutId,
      whole: wholeOf(input.plannedS, null, input.ride),
    };
  }
  const steps = expandedSteps(content, input.ftpWatts);
  return {
    kind: "steps",
    planWorkoutId: input.planWorkoutId,
    ftpWatts: input.ftpWatts,
    whole: wholeOf(planWorkoutContentSeconds(content), content.load, input.ride),
    steps: steps.map(({ step }) => step),
    alignedBy: alignmentOf(steps, input),
    lapsReadAtMs:
      input.laps.kind === "read" || input.laps.kind === "no-file" ? input.laps.readAtMs : null,
    heartRate: heartRateOf(input, content.zone),
  };
}
