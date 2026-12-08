import type {
  CadenceRange,
  ExecutableWorkout,
  StepTarget,
  WorkoutCue,
} from "@enduragent/kernel/trainer";
import {
  InvalidWorkoutError,
  intervalsWorkoutStepsSchema,
  serializeIntervalsWorkoutSteps,
  type IntervalsWorkoutSteps,
} from "../intervals-serializer.js";
import type { CyclingPowerZone } from "../zones.js";
import {
  MAX_REPEAT_TIMES,
  executableWorkoutFromBlocks,
  fractionTarget,
  labelRepeatSteps,
  percentTarget,
  sectionIntent,
  wattsTarget,
  zoneFtpFraction,
  type TrainerBlock,
  type TrainerSection,
  type UnlabeledStepDraft,
} from "./blocks.js";

export type IntervalsDslErrorReason =
  | "empty"
  | "unknown_line"
  | "invalid_step"
  | "unsupported_step"
  | "unrepresentable";

export class IntervalsDslError extends Error {
  constructor(
    readonly reason: IntervalsDslErrorReason,
    readonly line: number | null,
    detail: string,
  ) {
    super(line === null ? detail : `line ${line}: ${detail}`);
    this.name = "IntervalsDslError";
  }
}

type IntervalsStep = IntervalsWorkoutSteps["steps"][number];
type SimpleIntervalsStep = Exclude<IntervalsStep, { readonly type: "set" }>;
type IntervalsPower = NonNullable<SimpleIntervalsStep["power"]>;
type IntervalsCadence = NonNullable<SimpleIntervalsStep["cadence"]>;

type DslPower =
  | {
      readonly kind: "percent_ftp" | "watts";
      readonly low: number;
      readonly high: number;
      readonly range: boolean;
    }
  | {
      readonly kind: "zone";
      readonly low: CyclingPowerZone;
      readonly high: CyclingPowerZone;
      readonly range: boolean;
    };

interface DslStep {
  readonly line: number;
  readonly seconds: number;
  readonly ramp: boolean;
  readonly power: DslPower | null;
  readonly cadence: CadenceRange | null;
  readonly cadenceIsRange: boolean;
  readonly label: string | null;
  readonly cues: readonly WorkoutCue[];
}

type DslBlock =
  | { readonly kind: "step"; readonly section: TrainerSection; readonly step: DslStep }
  | {
      readonly kind: "repeat";
      readonly line: number;
      readonly times: number;
      readonly steps: readonly DslStep[];
    };

const ZONES: readonly CyclingPowerZone[] = [1, 2, 3, 4, 5, 6, 7];
const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
const PERCENT_RANGE = new RegExp(`^${NUMBER}%?-${NUMBER}%$`, "u");
const PERCENT_VALUE = new RegExp(`^${NUMBER}%$`, "u");
const WATTS_RANGE = new RegExp(`^${NUMBER}w?-${NUMBER}w$`, "iu");
const WATTS_VALUE = new RegExp(`^${NUMBER}w$`, "iu");
const ZONE_RANGE = /^z([1-7])-z([1-7])$/iu;
const ZONE_VALUE = /^z([1-7])$/iu;
const CADENCE_RANGE = /^(\d+)-(\d+)rpm$/iu;
const CADENCE_VALUE = /^(\d+)rpm$/iu;
const HMS_DURATION = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/iu;
const MINUTE_SECOND_DURATION = /^(\d+)m(\d+)$/iu;
const PRIME_DURATION = /^(?:(\d+)')?(?:(\d+)")?$/u;
const DISTANCE = /^\d+(?:\.\d+)?(?:km|mi|mtr|yd)$/iu;
const UNSUPPORTED_TARGET_SUFFIX = /^(?:hr|lthr|pace|mmp)$/iu;
const UNSUPPORTED_TARGET = /^(?:cz\d|\d+:\d{2}|%hr|%lthr)/iu;
const REPEAT_SUFFIX = /x$/iu;
const TRAILING_COUNT = /(?<!\d)(\d+)$/u;
const SECTION_HEADER = /^(?:(warm[\s-]?up)|(main(?:[\s-]?set)?)|(cool[\s-]?down))$/iu;
const PROMPT_MARKER = /(?<!\d)(\d+)\^/gu;
const PROMPT_SEPARATOR = "<!>";

function positiveNumber(raw: string | undefined, line: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new IntervalsDslError("invalid_step", line, `"${raw}" must be a positive number`);
  }
  return value;
}

function zone(raw: string | undefined): CyclingPowerZone {
  return ZONES[Number(raw) - 1];
}

function durationSeconds(token: string): number | null {
  const minuteSecond = MINUTE_SECOND_DURATION.exec(token);
  if (minuteSecond !== null) return Number(minuteSecond[1]) * 60 + Number(minuteSecond[2]);
  const hms = HMS_DURATION.exec(token);
  if (hms !== null) {
    return Number(hms[1] ?? 0) * 3_600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  }
  const prime = PRIME_DURATION.exec(token);
  if (prime !== null) return Number(prime[1] ?? 0) * 60 + Number(prime[2] ?? 0);
  return null;
}

function firstDuration(
  tokens: readonly string[],
): { readonly index: number; readonly seconds: number } | null {
  for (const [index, token] of tokens.entries()) {
    const seconds = durationSeconds(token);
    if (seconds !== null) return { index, seconds };
  }
  return null;
}

function parsePower(token: string, line: number): DslPower | null {
  const percentRange = PERCENT_RANGE.exec(token);
  if (percentRange !== null) {
    const low = positiveNumber(percentRange[1], line);
    return { kind: "percent_ftp", low, high: positiveNumber(percentRange[2], line), range: true };
  }
  const percent = PERCENT_VALUE.exec(token);
  if (percent !== null) {
    const value = positiveNumber(percent[1], line);
    return { kind: "percent_ftp", low: value, high: value, range: false };
  }
  const wattsRange = WATTS_RANGE.exec(token);
  if (wattsRange !== null) {
    const low = positiveNumber(wattsRange[1], line);
    return { kind: "watts", low, high: positiveNumber(wattsRange[2], line), range: true };
  }
  const watts = WATTS_VALUE.exec(token);
  if (watts !== null) {
    const value = positiveNumber(watts[1], line);
    return { kind: "watts", low: value, high: value, range: false };
  }
  const zoneRange = ZONE_RANGE.exec(token);
  if (zoneRange !== null) {
    return { kind: "zone", low: zone(zoneRange[1]), high: zone(zoneRange[2]), range: true };
  }
  const zoneValue = ZONE_VALUE.exec(token);
  if (zoneValue !== null) {
    const value = zone(zoneValue[1]);
    return { kind: "zone", low: value, high: value, range: false };
  }
  return null;
}

function parseCadence(token: string, line: number): CadenceRange | null {
  const range = CADENCE_RANGE.exec(token);
  if (range !== null) {
    return { low: positiveNumber(range[1], line), high: positiveNumber(range[2], line) };
  }
  const value = CADENCE_VALUE.exec(token);
  if (value === null) return null;
  const rpm = positiveNumber(value[1], line);
  return { low: rpm, high: rpm };
}

function parsePrompts(text: string, seconds: number, line: number): WorkoutCue[] {
  const markers = [...text.matchAll(PROMPT_MARKER)];
  const cues: WorkoutCue[] = [];
  const add = (offsetSeconds: number, raw: string): void => {
    const cueText = raw.trim();
    if (cueText.length === 0) return;
    if (offsetSeconds >= seconds) {
      throw new IntervalsDslError(
        "invalid_step",
        line,
        `prompt at ${offsetSeconds}s is past the step`,
      );
    }
    cues.push({ offsetSeconds, text: cueText });
  };
  add(0, text.slice(0, markers[0]?.index ?? text.length));
  markers.forEach((marker, index) => {
    const start = marker.index + marker[0].length;
    add(Number(marker[1]), text.slice(start, markers[index + 1]?.index ?? text.length));
  });
  return cues;
}

function parseStepLine(body: string, line: number): DslStep {
  const separator = body.indexOf(PROMPT_SEPARATOR);
  const prompts = separator === -1 ? "" : body.slice(0, separator);
  const tokens = body
    .slice(separator === -1 ? 0 : separator + PROMPT_SEPARATOR.length)
    .split(/\s+/u)
    .filter((token) => token.length > 0);
  const duration = firstDuration(tokens);
  if (duration === null) {
    const distance = tokens.some((token) => DISTANCE.test(token));
    throw new IntervalsDslError(
      distance ? "unsupported_step" : "invalid_step",
      line,
      distance ? "distance steps are not supported" : "step has no duration",
    );
  }
  const seconds = duration.seconds;
  if (seconds < 1) throw new IntervalsDslError("invalid_step", line, "duration must be positive");

  let index = duration.index + 1;
  let ramp = false;
  let power: DslPower | null = null;
  let freeride = false;
  let cadence: CadenceRange | null = null;
  let cadenceIsRange = false;
  for (; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1] ?? "";
    if (power === null && !freeride && !ramp && token.toLowerCase() === "ramp") {
      if (parsePower(next, line)?.range !== true) break;
      ramp = true;
      continue;
    }
    const parsedPower: DslPower | null =
      power === null && !freeride ? parsePower(token, line) : null;
    if (parsedPower !== null) {
      if (UNSUPPORTED_TARGET_SUFFIX.test(next)) {
        throw new IntervalsDslError("unsupported_step", line, `${next} targets are not supported`);
      }
      power = parsedPower;
      continue;
    }
    if (power === null && !ramp && !freeride && token.toLowerCase() === "freeride") {
      freeride = true;
      continue;
    }
    const parsedCadence: CadenceRange | null = cadence === null ? parseCadence(token, line) : null;
    if (parsedCadence !== null) {
      cadence = parsedCadence;
      cadenceIsRange = CADENCE_RANGE.test(token);
      continue;
    }
    if (power === null && !freeride && UNSUPPORTED_TARGET.test(token)) {
      throw new IntervalsDslError("unsupported_step", line, `"${token}" target is not supported`);
    }
    break;
  }
  if (power !== null && !ramp && power.low > power.high) {
    throw new IntervalsDslError("invalid_step", line, "power range low must not exceed high");
  }
  if (cadence !== null && cadence.low > cadence.high) {
    throw new IntervalsDslError("invalid_step", line, "cadence range low must not exceed high");
  }
  const label = [...tokens.slice(0, duration.index), ...tokens.slice(index)].join(" ");
  return {
    line,
    seconds,
    ramp,
    power,
    cadence,
    cadenceIsRange,
    label: label.length > 0 ? label : null,
    cues: parsePrompts(prompts, seconds, line),
  };
}

interface Header {
  readonly section: TrainerSection | null;
  readonly times: number | null;
}

function headerSection(text: string): TrainerSection | null {
  const match = SECTION_HEADER.exec(text);
  if (match === null) return null;
  if (match[1] !== undefined) return "warmup";
  return match[2] !== undefined ? "main" : "cooldown";
}

interface RepeatHeader {
  readonly label: string;
  readonly count: string;
}

function repeatHeader(text: string): RepeatHeader | null {
  if (!REPEAT_SUFFIX.test(text)) return null;
  const body = text.slice(0, -1).trimEnd();
  const count = TRAILING_COUNT.exec(body);
  if (count === null) return null;
  return { label: body.slice(0, count.index).trimEnd(), count: count[1] ?? "" };
}

function parseHeader(text: string, line: number): Header | null {
  const trimmed = text.replace(/:$/u, "").trim();
  const repeat = repeatHeader(trimmed);
  if (repeat === null) {
    const section = headerSection(trimmed);
    return section === null ? null : { section, times: null };
  }
  const times = Number(repeat.count);
  if (!Number.isSafeInteger(times) || times < 1 || times > MAX_REPEAT_TIMES) {
    throw new IntervalsDslError(
      "invalid_step",
      line,
      `repeat count must be 1..${MAX_REPEAT_TIMES}`,
    );
  }
  return { section: headerSection(repeat.label), times };
}

interface OpenRepeat {
  readonly line: number;
  readonly times: number;
  readonly steps: DslStep[];
}

function parseDocument(text: string): readonly DslBlock[] {
  const blocks: DslBlock[] = [];
  let section: TrainerSection = "main";
  let open: OpenRepeat | null = null;
  const close = (): void => {
    if (open === null) return;
    if (open.steps.length === 0) {
      throw new IntervalsDslError("invalid_step", open.line, "repeat has no steps");
    }
    blocks.push({ kind: "repeat", line: open.line, times: open.times, steps: open.steps });
    open = null;
  };
  text.split(/\r\n|\r|\n/u).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      close();
      section = "main";
      return;
    }
    if (trimmed.startsWith("-")) {
      const step = parseStepLine(trimmed.slice(1), line);
      if (open === null) blocks.push({ kind: "step", section, step });
      else open.steps.push(step);
      return;
    }
    const header = parseHeader(trimmed, line);
    if (header === null) {
      throw new IntervalsDslError("unknown_line", line, `unrecognized line "${trimmed}"`);
    }
    close();
    if (header.section !== null) section = header.section;
    if (header.times !== null) open = { line, times: header.times, steps: [] };
  });
  close();
  if (blocks.length === 0) throw new IntervalsDslError("empty", null, "workout has no steps");
  return blocks;
}

function dslTarget(step: DslStep): StepTarget {
  const power = step.power;
  if (power === null) return { kind: "free_ride", slopePercent: null };
  switch (power.kind) {
    case "percent_ftp":
      return percentTarget(power.low, power.high, step.ramp);
    case "watts":
      return wattsTarget(power.low, power.high, step.ramp);
    case "zone":
      return fractionTarget(zoneFtpFraction(power.low), zoneFtpFraction(power.high), step.ramp);
  }
}

function draft(step: DslStep): UnlabeledStepDraft {
  return {
    seconds: step.seconds,
    target: dslTarget(step),
    cadenceRpm: step.cadence,
    label: step.label,
    cues: step.cues,
  };
}

export function intervalsTextToExecutableWorkout(text: string, title: string): ExecutableWorkout {
  const blocks = parseDocument(text).map((block): TrainerBlock =>
    block.kind === "step"
      ? { kind: "step", step: { ...draft(block.step), intent: sectionIntent(block.section) } }
      : { kind: "repeat", times: block.times, steps: labelRepeatSteps(block.steps.map(draft)) },
  );
  return executableWorkoutFromBlocks(title, blocks);
}

function intervalsPower(power: DslPower): IntervalsPower {
  return power.range
    ? { kind: power.kind, low: power.low, high: power.high }
    : { kind: power.kind, value: power.low };
}

function intervalsCadence(step: DslStep): IntervalsCadence | null {
  if (step.cadence === null) return null;
  return step.cadenceIsRange
    ? { low: step.cadence.low, high: step.cadence.high }
    : { target: step.cadence.low };
}

function simpleStep(step: DslStep, type: SimpleIntervalsStep["type"]): SimpleIntervalsStep {
  const cadence = intervalsCadence(step);
  return {
    type,
    duration: { value: step.seconds, unit: "seconds" },
    ...(step.power === null ? {} : { power: intervalsPower(step.power) }),
    ...(cadence === null ? {} : { cadence }),
    ...(step.label === null ? {} : { label: step.label }),
  };
}

function topLevelType(section: TrainerSection, step: DslStep): SimpleIntervalsStep["type"] {
  if (step.ramp) return "ramp";
  if (section !== "main") return section;
  return step.power === null ? "freeride" : "steady";
}

function intervalsStep(block: DslBlock): IntervalsStep {
  if (block.kind === "step") return simpleStep(block.step, topLevelType(block.section, block.step));
  const [interval, recovery] = block.steps;
  if (block.steps.length !== 2 || interval === undefined || recovery === undefined) {
    throw new IntervalsDslError(
      "unrepresentable",
      block.line,
      "a repeat must hold exactly one interval and one recovery step",
    );
  }
  return {
    type: "set",
    repeat: block.times,
    interval: simpleStep(interval, interval.ramp ? "ramp" : "interval"),
    recovery: simpleStep(recovery, recovery.ramp ? "ramp" : "recovery"),
  };
}

function serializable(steps: IntervalsWorkoutSteps): IntervalsWorkoutSteps {
  try {
    serializeIntervalsWorkoutSteps(steps);
    return steps;
  } catch (error) {
    if (error instanceof InvalidWorkoutError) {
      throw new IntervalsDslError("unrepresentable", null, error.message);
    }
    throw error;
  }
}

export function intervalsTextToWorkoutSteps(text: string): IntervalsWorkoutSteps {
  const parsed = intervalsWorkoutStepsSchema.safeParse({
    steps: parseDocument(text).map(intervalsStep),
  });
  if (!parsed.success) {
    throw new IntervalsDslError(
      "unrepresentable",
      null,
      parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    );
  }
  return serializable(parsed.data);
}
