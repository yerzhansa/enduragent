import {
  currentSegment,
  hasHardWorkAhead,
  inHardWork,
  isHardBlockStart,
  segmentSeconds,
  type BridgeCueKind,
  type CueFloor,
  type RunnerEvent,
  type RunnerSegment,
  type RunnerState,
  type RunnerTransition,
} from "./runner-state.js";

export const PROMOTE_SECONDS_BEFORE_HARD = 20;
export const HEADS_UP_SECONDS_BEFORE_HARD = 15;
export const COUNTDOWN_EMPHASIS_SECONDS_BEFORE_HARD = 10;
export const COUNTDOWN_SECONDS = [3, 2, 1] as const;
export const QUARTER_CHUNK_MIN_SECONDS = 180;
export const TWO_MINUTE_CHUNK_MIN_SECONDS = 600;
export const TWO_MINUTE_CHUNK_SECONDS = 120;
const QUARTERS = [1, 2, 3] as const;

interface BridgeCue {
  readonly kind: BridgeCueKind;
  readonly secondsToHard: number;
}

const BRIDGE_CUES: readonly BridgeCue[] = [
  { kind: "promote", secondsToHard: PROMOTE_SECONDS_BEFORE_HARD },
  { kind: "heads_up", secondsToHard: HEADS_UP_SECONDS_BEFORE_HARD },
  { kind: "countdown_emphasis", secondsToHard: COUNTDOWN_EMPHASIS_SECONDS_BEFORE_HARD },
  ...COUNTDOWN_SECONDS.map((seconds): BridgeCue => ({ kind: "countdown", secondsToHard: seconds })),
  { kind: "hard_start", secondsToHard: 0 },
];

export function chunkBoundaries(segment: RunnerSegment): readonly number[] {
  if (!segment.hard) return [];
  const seconds = segmentSeconds(segment);
  if (seconds >= TWO_MINUTE_CHUNK_MIN_SECONDS) {
    const count = Math.ceil(seconds / TWO_MINUTE_CHUNK_SECONDS) - 1;
    return Array.from({ length: count }, (_, chunk) => (chunk + 1) * TWO_MINUTE_CHUNK_SECONDS);
  }
  if (seconds >= QUARTER_CHUNK_MIN_SECONDS) {
    return QUARTERS.map((quarter) => Math.round((seconds * quarter) / 4));
  }
  return [];
}

function floorFor(floors: readonly CueFloor[], stepIndex: number): number {
  return (
    floors.find((floor) => floor.stepIndex === stepIndex)?.secondsToHard ?? Number.POSITIVE_INFINITY
  );
}

function bridgeCues(state: RunnerState): RunnerTransition {
  const events: RunnerEvent[] = [];
  const inHardTime = currentSegment(state).hard;
  let floors = state.cueFloors;
  let secondsToStart = -state.stepElapsedSeconds;
  for (
    let index = state.index;
    index < state.segments.length && secondsToStart <= PROMOTE_SECONDS_BEFORE_HARD;
    index += 1
  ) {
    const cue = BRIDGE_CUES.find((candidate) => candidate.secondsToHard === secondsToStart);
    const audible = cue !== undefined && (cue.kind === "hard_start" || !inHardTime);
    if (
      audible &&
      isHardBlockStart(state.segments, index) &&
      secondsToStart < floorFor(floors, index)
    ) {
      events.push({
        kind: cue.kind,
        atSeconds: state.elapsedSeconds,
        stepIndex: index,
        secondsToHard: secondsToStart,
      });
      floors = [
        ...floors.filter((floor) => floor.stepIndex > state.index && floor.stepIndex !== index),
        { stepIndex: index, secondsToHard: secondsToStart },
      ];
    }
    secondsToStart += segmentSeconds(state.segments[index]);
  }
  return { state: floors === state.cueFloors ? state : { ...state, cueFloors: floors }, events };
}

function chunkEvents(state: RunnerState): readonly RunnerEvent[] {
  const boundaries = chunkBoundaries(currentSegment(state));
  const chunk = boundaries.indexOf(state.stepElapsedSeconds) + 1;
  if (chunk === 0) return [];
  return [
    {
      kind: "chunk_boundary",
      atSeconds: state.elapsedSeconds,
      stepIndex: state.index,
      chunk,
      chunks: boundaries.length + 1,
    },
  ];
}

function textCueEvents(state: RunnerState): readonly RunnerEvent[] {
  return currentSegment(state)
    .step.cues.filter((cue) => cue.offsetSeconds === state.stepElapsedSeconds)
    .map((cue): RunnerEvent => ({
      kind: "text_cue",
      atSeconds: state.elapsedSeconds,
      stepIndex: state.index,
      text: cue.text,
    }));
}

function boundaryEvents(before: RunnerState, after: RunnerState): readonly RunnerEvent[] {
  const events: RunnerEvent[] = [];
  if (inHardWork(before) && !inHardWork(after)) {
    events.push({ kind: "relief", atSeconds: after.elapsedSeconds, stepIndex: before.index });
  }
  if (after.hardWorkRidden && !hasHardWorkAhead(after) && hasHardWorkAhead(before)) {
    events.push({ kind: "hard_work_done", atSeconds: after.elapsedSeconds });
  }
  if (after.status === "finished" && before.status !== "finished") {
    events.push({ kind: "workout_finished", atSeconds: after.elapsedSeconds });
  }
  return events;
}

export function settle(before: RunnerState, after: RunnerState): RunnerTransition {
  const boundary = boundaryEvents(before, after);
  if (after.status === "finished" || after.status === "ready") {
    return { state: after, events: boundary };
  }
  const entered = before.status === "ready" || before.index !== after.index;
  if (!entered && before.stepElapsedSeconds === after.stepElapsedSeconds) {
    return { state: after, events: boundary };
  }
  const bridge = bridgeCues(after);
  const started: readonly RunnerEvent[] = entered
    ? [{ kind: "step_started", atSeconds: after.elapsedSeconds, stepIndex: after.index }]
    : [];
  return {
    state: bridge.state,
    events: [
      ...boundary,
      ...started,
      ...bridge.events,
      ...chunkEvents(after),
      ...textCueEvents(after),
    ],
  };
}
