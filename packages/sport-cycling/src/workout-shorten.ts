import {
  workoutLoad,
  type WorkoutBlock,
  type WorkoutContent,
  type WorkoutStep,
} from "./workout-steps.js";

const MINUTE = 60;

function kept(step: WorkoutStep): boolean {
  return step.part === "recovery" || step.seconds < MINUTE;
}

function secondsOf(blocks: readonly WorkoutBlock[], counts: (step: WorkoutStep) => boolean) {
  return blocks.reduce(
    (sum, block) =>
      block.kind === "step"
        ? sum + (counts(block.step) ? block.step.seconds : 0)
        : sum +
          block.times *
            block.steps.reduce((inner, step) => inner + (counts(step) ? step.seconds : 0), 0),
    0,
  );
}

function scaled(step: WorkoutStep, ratio: number): WorkoutStep {
  if (kept(step)) return step;
  const seconds = Math.max(MINUTE, Math.round((step.seconds * ratio) / MINUTE) * MINUTE);
  return { ...step, seconds };
}

function fit(blocks: readonly WorkoutBlock[], target: number): WorkoutBlock[] | undefined {
  const fixed = secondsOf(blocks, kept);
  const scalable = secondsOf(blocks, (step) => !kept(step));
  if (scalable === 0 || target <= fixed) return undefined;
  const ratio = (target - fixed) / scalable;
  const next: WorkoutBlock[] = blocks.map((block) =>
    block.kind === "step"
      ? { kind: "step", step: scaled(block.step, ratio) }
      : { ...block, steps: [scaled(block.steps[0], ratio), scaled(block.steps[1], ratio)] },
  );
  const last = next.reduce((found, block, index) => (block.kind === "step" ? index : found), -1);
  const absorber = next[last];
  const remainder = target - secondsOf(next, () => true);
  if (absorber?.kind !== "step" || absorber.step.seconds + remainder < MINUTE) return undefined;
  next[last] = {
    kind: "step",
    step: { ...absorber.step, seconds: absorber.step.seconds + remainder },
  };
  return next;
}

function fewerSets(blocks: readonly WorkoutBlock[]): WorkoutBlock[] | undefined {
  const sizes = blocks.map((block) =>
    block.kind === "repeat" && block.times > 2
      ? block.times * (block.steps[0].seconds + block.steps[1].seconds)
      : 0,
  );
  const largest = Math.max(...sizes);
  if (largest === 0) return undefined;
  const index = sizes.indexOf(largest);
  return blocks.map((block, position) =>
    position === index && block.kind === "repeat" ? { ...block, times: block.times - 1 } : block,
  );
}

export function shortenedContent(
  content: WorkoutContent,
  minutes: number,
): WorkoutContent | undefined {
  const target = minutes * MINUTE;
  let blocks: readonly WorkoutBlock[] | undefined = content.blocks;
  while (blocks !== undefined) {
    const fitted = fit(blocks, target);
    if (fitted !== undefined) return { ...content, load: workoutLoad(fitted), blocks: fitted };
    blocks = fewerSets(blocks);
  }
  return undefined;
}
