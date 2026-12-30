import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFacts, FACT_COUNT } from "./facts.ts";

const modelDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "model", "chat");

const TLC_VERSION = "1.7.4";
const TLC_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLC_VERSION}/tla2tools.jar`;
const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

/** Each model is a module with a config of the same name. */
const MODELS = [
  "ChatQueue",
  "ChatWorkout",
  "ChatFeed",
  "ReplySaving",
  "CustomWorkoutActions",
] as const;
type Model = (typeof MODELS)[number];

/** The window and the borders, which the three Chat models share. */
const SHARED_MODULE = "ChatParts";
const MEMORY: Record<Model, string> = {
  ChatQueue: "-Xmx16g",
  ChatWorkout: "-Xmx4g",
  ChatFeed: "-Xmx4g",
  ReplySaving: "-Xmx1g",
  CustomWorkoutActions: "-Xmx1g",
};

/** For each model: the rule that is taken out, and the property that must break. */
const FAULTS: Record<Model, readonly (readonly [ruleOff: string, caughtBy: string])[]> = {
  ChatQueue: [
    ["accept-once", "RepliedAtMostOnce"],
    ["removed-stays-removed", "RemovedStaysRemoved"],
    ["remove-takes-one", "OneRemoveTakesOne"],
    ["retried-turn-goes-first", "TurnKeepsItsCards"],
    ["remove-keeps-the-turn", "TurnKeepsItsCards"],
    ["keep-what-waits", "NothingIsLost"],
    ["window-keeps-the-remove", "RemoveArrives"],
    ["answer-names-the-question", "AnswerHadSeenTheQuestion"],
    ["answer-names-which-question", "AnswerHadSeenTheQuestion"],
    ["one-reply-at-a-time", "OneReplyAtATime"],
    ["go-in-order", "InOrder"],
    ["close-stored-turns", "RepliedAtMostOnce"],
    ["quit-means-stopped", "QuitNeverRestarts"],
    ["stopped-holds-the-queue", "StoppedHoldsTheQueue"],
    ["stopped-waits-for-retry", "OnlyRetryRestarts"],
    ["check-the-ai-again", "WaitingGoes"],
    ["read-the-limit-again", "WaitingGoes"],
    ["coach-process-sends", "WaitingGoes"],
    ["cards-never-block", "WaitingGoes"],
    ["only-the-answer-closes", "OnlyTheAnswerCloses"],
    ["first-answer-counts", "OneAnswer"],
    ["waiting-option-can-go", "DeleteIsNeverStuck"],
    ["one-card-per-turn", "OneCardPerTurn"],
    ["delete-waits-for-messages", "NothingErasedUnanswered"],
    ["delete-waits-for-options", "NothingErasedUnanswered"],
    ["stopped-holds-the-queue", "TurnTakesItsSteps"],
    ["delete-waits-for-messages", "DeleteWaitsForTheTurn"],
    ["tell-every-change", "EveryChangeIsTold"],
    ["count-the-changes", "WindowShowsTheTruth"],
  ],
  ChatWorkout: [
    ["stop-removes-half-cards", "NoHalfCard"],
    ["commit-before-store", "StoredReplyHasItsCard"],
    ["card-after-the-turn", "CardComesAfterItsReply"],
    ["post-before-close", "NoHiddenWorkout"],
    ["start-posts-the-card", "NoHiddenWorkout"],
    ["leaving-posts-the-card", "NoHiddenWorkout"],
    ["delete-closes-workouts", "NoHiddenWorkout"],
    ["one-workout-card", "OneWorkoutCard"],
    ["card-only-writes", "NoUnreviewedWrite"],
    ["send-names-the-version", "NoUnreviewedWrite"],
    ["send-takes-the-account", "OnlyTheRightAccount"],
    ["each-write-checks-the-account", "OnlyTheRightAccount"],
    ["look-checks-the-account", "NoDuplicateWrite"],
    ["probe-before-writing-again", "NoDuplicateWrite"],
    ["dismiss-looks-first", "NotSentIsTrue"],
    ["request-keeps-the-card", "CardWaitsForTheAthlete"],
    ["sent-needs-an-answer", "SentIsTrue"],
    ["send-needs-no-window", "EverySendEnds"],
    ["expired-is-never-sent", "ExpiredIsNeverSent"],
    ["unsure-can-close", "NoDeadEndCard"],
    ["mark-after-send", "ReplacedAfterSend"],
    ["record-what-is-posted", "ReplacedWhenPosted"],
    ["choice-names-the-version", "ReplaceWasClickedOnThisVersion"],
    ["refused-send-keeps-the-choice", "OnlyASendChangesTheChoice"],
    ["one-workout-card", "WorkoutTakesItsSteps"],
    ["tell-every-change", "EveryChangeIsTold"],
    ["count-the-changes", "WindowShowsTheTruth"],
  ],
  ChatFeed: [
    ["stop-ends-the-check", "CheckLivesInsideTheReply"],
    ["check-has-a-limit", "EveryReplyEnds"],
    ["only-a-press-applies", "OnlyAPressApplies"],
    ["delete-keeps-plan-change", "PlanChangeWaitsForTheAthlete"],
    ["close-old-check", "OldCheckIsGone"],
    ["approve-names-the-draft", "ApprovedDraftWasShown"],
    ["tell-every-change", "EveryChangeIsTold"],
    ["count-the-changes", "WindowShowsTheTruth"],
    ["tick-shows-a-gap", "WindowCatchesUp"],
    ["delete-waits-for-messages", "DeleteIsWhole"],
    ["delete-closes-workouts", "DeleteIsWhole"],
  ],
  ReplySaving: [
    ["keep-the-reply", "FinishedIsNotAskedAgain"],
    ["retry-only-saves", "FinishedIsNotAskedAgain"],
    ["forget-after-saving", "SavedAtMostOnce"],
    ["close-saved-turns", "SavedAtMostOnce"],
    ["one-save-at-a-time", "DiscardedIsNeverSaved"],
    ["save-only-this-turn", "DiscardedIsNeverSaved"],
    ["send-in-order", "LaterMessagesWait"],
    ["unsaved-holds-the-queue", "LaterMessagesWait"],
    ["save-again-without-a-press", "KeptReplyEnds"],
    ["saving-wakes-the-queue", "NextMessageGoes"],
    ["part-is-no-reply", "OnlyAFinishedReplyIsSaved"],
    ["new-try-forgets-the-end", "EndIsTrue"],
    ["tell-the-saved-note", "NothingIsSavedTwice"],
    ["claim-keeps-the-note", "NothingIsSavedTwice"],
    ["restart-keeps-the-note", "NothingIsSavedTwice"],
    ["failed-step-starts-nothing", "NothingIsSavedTwice"],
    ["settle-the-held-save", "NewFactIsWritten"],
    ["tell-new-from-old", "NothingIsSavedTwice"],
    ["hold-every-save", "NothingIsSavedTwice"],
  ],
  CustomWorkoutActions: [
    ["one-action-at-a-time", "KeepOrRestoreNotBoth"],
    ["one-action-at-a-time", "WritesWhatItChecked"],
    ["one-action-at-a-time", "LedgerMatchesIntervals"],
    ["free-the-workout-on-failure", "EveryPressIsAnswered"],
  ],
};

interface Fault {
  readonly model: Model;
  readonly ruleOff: string;
  readonly caughtBy: string;
}

type Outcome = "holds" | "breaks";

interface TlcRun {
  readonly outcome: Outcome;
  readonly broken: string;
  readonly generated: string;
  readonly distinct: string;
  readonly depth: string;
  readonly seconds: number;
  readonly output: string;
}

function parseOptions(argv: readonly string[]): {
  readonly only: string | undefined;
  readonly trace: boolean;
  readonly facts: boolean;
} {
  let only: string | undefined;
  let trace = false;
  let facts = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--only") only = argv[++index];
    else if (argument === "--trace") trace = true;
    else if (argument === "--facts") facts = true;
    else
      throw new Error(
        `unknown argument ${argument}; use --only design|faults|<model>|<rule>, --trace or --facts`,
      );
  }
  return { only, trace, facts };
}

async function tlaTools(): Promise<string> {
  const configured = process.env.TLA2TOOLS;
  const jar =
    configured ?? join(homedir(), ".cache", "enduragent-verify", `tla2tools-${TLC_VERSION}.jar`);
  if (!existsSync(jar)) {
    if (configured !== undefined)
      throw new Error(`TLA2TOOLS points at ${jar}, which does not exist`);
    mkdirSync(dirname(jar), { recursive: true });
    const response = await fetch(TLC_URL);
    if (!response.ok)
      throw new Error(`downloading TLC ${TLC_VERSION} failed: HTTP ${response.status}`);
    writeFileSync(jar, Buffer.from(await response.arrayBuffer()));
  }
  const digest = createHash("sha256").update(readFileSync(jar)).digest("hex");
  if (digest !== TLC_SHA256) throw new Error(`${jar} is not TLC ${TLC_VERSION} (sha256 ${digest})`);
  return jar;
}

function javaBinary(): string {
  const java = process.env.JAVA ?? "java";
  if (spawnSync(java, ["-version"], { encoding: "utf8" }).status !== 0)
    throw new Error(
      `no Java runtime at "${java}"; install Java 11 or newer, or set JAVA to its java binary`,
    );
  return java;
}

function designConfig(model: Model): string {
  return readFileSync(join(modelDir, `${model}.cfg`), "utf8");
}

function faultConfig({ model, ruleOff, caughtBy }: Fault): string {
  const [constants = "", checks = ""] = designConfig(model).split("SPECIFICATION Spec");
  const broken = constants.replace("Without = {}", `Without = {"${ruleOff}"}`);
  if (broken === constants) throw new Error("the design config takes a rule out");
  const named = new RegExp(`^\\s+${caughtBy}$`, "m");
  if (!named.test(checks)) throw new Error(`${model}.cfg does not check ${caughtBy}`);
  const invariants = checks.split("PROPERTIES")[0] ?? "";
  const keyword = named.test(invariants) ? "INVARIANT" : "PROPERTY";
  return `${broken}SPECIFICATION Spec\n${keyword} ${caughtBy}\nCHECK_DEADLOCK FALSE\n`;
}

function brokenRule(output: string): string | undefined {
  return (
    /Invariant (\w+) is violated/.exec(output)?.[1] ??
    /Action property (\w+) is violated/.exec(output)?.[1] ??
    (output.includes("Temporal properties were violated") ? "a liveness property" : undefined)
  );
}

function runTlc(
  java: string,
  jar: string,
  dir: string,
  model: Model,
  config: string,
  livenessCheck: "default" | "final",
): TlcRun {
  mkdirSync(dir, { recursive: true });
  for (const module of [SHARED_MODULE, model])
    copyFileSync(join(modelDir, `${module}.tla`), join(dir, `${module}.tla`));
  writeFileSync(join(dir, `${model}.cfg`), config);
  const started = Date.now();
  const result = spawnSync(
    java,
    [
      MEMORY[model],
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-workers",
      String(Math.min(6, availableParallelism())),
      "-cleanup",
      "-lncheck",
      livenessCheck,
      "-metadir",
      join(dir, "states"),
      "-config",
      `${model}.cfg`,
      `${model}.tla`,
    ],
    { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const output = `${result.stdout}${result.stderr}`;
  const counts = [...output.matchAll(/([\d,]+) states generated.*?, ([\d,]+) distinct/g)].at(-1);
  const broken = brokenRule(output);
  if (
    broken === undefined &&
    !output.includes("Model checking completed. No error has been found.")
  )
    throw new Error(`TLC did not finish in ${dir}\n${output.slice(-3000)}`);
  return {
    outcome: broken === undefined ? "holds" : "breaks",
    broken: broken ?? "",
    generated: counts?.[1] ?? "?",
    distinct: counts?.[2] ?? "?",
    depth: /depth of the complete state graph search is (\d+)/.exec(output)?.[1] ?? "-",
    seconds: Math.round((Date.now() - started) / 1000),
    output,
  };
}

function traceOf(output: string): string {
  const start = output.indexOf("State 1:");
  const end = output.search(/\n\d+ states generated/);
  return start < 0 ? output : output.slice(start, end < 0 ? undefined : end).trim();
}

function report(ok: boolean, name: string, expected: string, run: TlcRun): void {
  process.stdout.write(
    `${ok ? "ok      " : "MISMATCH"}  ${name}: ${expected}; ${run.distinct} distinct states, ${run.generated} generated, depth ${run.depth}, ${run.seconds} s\n`,
  );
}

function reportFacts(): void {
  const changed = checkFacts(MODELS.flatMap((model) => FAULTS[model].map(([ruleOff]) => ruleOff)));
  for (const line of changed) process.stdout.write(`CHANGED   ${line}\n`);
  if (changed.length > 0) process.exitCode = 1;
  else process.stdout.write(`ok        all ${FACT_COUNT} functions are as they were read.\n`);
}

async function main(): Promise<void> {
  const { only, trace, facts } = parseOptions(process.argv.slice(2));
  if (facts) return reportFacts();
  const java = javaBinary();
  const jar = await tlaTools();
  const workDir = mkdtempSync(join(tmpdir(), "desktop-chat-"));
  const designs = MODELS.filter(
    (model) => only === undefined || only === "design" || only === model,
  );
  const faults = MODELS.flatMap((model) =>
    FAULTS[model].map(([ruleOff, caughtBy]): Fault => ({ model, ruleOff, caughtBy })),
  ).filter(
    ({ model, ruleOff }) =>
      only === undefined || only === "faults" || only === model || only === ruleOff,
  );
  if (designs.length + faults.length === 0) throw new Error(`nothing is named ${only}`);
  const started = Date.now();
  let mismatches = 0;
  for (const model of designs) {
    const run = runTlc(java, jar, join(workDir, model), model, designConfig(model), "final");
    const ok = run.outcome === "holds";
    if (!ok) mismatches += 1;
    report(ok, model, ok ? "all rules on, no violation" : `${run.broken} is violated`, run);
    if (!ok) process.stdout.write(`${traceOf(run.output)}\n`);
  }
  for (const fault of faults) {
    const { model, ruleOff, caughtBy } = fault;
    const dir = join(workDir, `${model}-${ruleOff}-${caughtBy}`);
    const run = runTlc(java, jar, dir, model, faultConfig(fault), "default");
    const ok = run.outcome === "breaks";
    if (!ok) mismatches += 1;
    report(ok, `${model} without ${ruleOff}`, `${caughtBy} ${run.outcome}`, run);
    if (trace) process.stdout.write(`${traceOf(run.output)}\n\n`);
  }
  rmSync(workDir, { recursive: true, force: true });
  process.stdout.write(
    mismatches === 0
      ? `\nTLC ${TLC_VERSION}: every result is the expected one, after ${Math.round((Date.now() - started) / 1000)} s.\n`
      : `\n${mismatches} result(s) are not what the design expects.\n`,
  );
  if (mismatches > 0) process.exitCode = 1;
}

await main();
