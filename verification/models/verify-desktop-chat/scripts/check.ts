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

const QUESTIONS = "DesktopChatQuestions.cfg";
const PROGRESS = "DesktopChatProgress.cfg";
const CARD_PROGRESS = "DesktopChatCardProgress.cfg";
const MIXED_PROGRESS = "DesktopChatMixedProgress.cfg";
const SAVING = "ReplySaving.cfg";
const DESIGN_CONFIGS = [
  "DesktopChat.cfg",
  QUESTIONS,
  PROGRESS,
  CARD_PROGRESS,
  MIXED_PROGRESS,
  SAVING,
] as const;
/** At most 16 GB. The safety runs keep their states outside the Java heap. */
const SAFETY_MEMORY = [
  "-Xmx5g",
  "-XX:MaxDirectMemorySize=11g",
  "-Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet",
] as const;
const LIVENESS_MEMORY = ["-Xmx16g"] as const;
const SAVING_MEMORY = ["-Xmx1g"] as const;
type DesignConfig = (typeof DESIGN_CONFIGS)[number];

const moduleOf = (config: DesignConfig): string =>
  config === SAVING ? "ReplySaving" : "DesktopChat";

function memoryOf(config: DesignConfig): readonly string[] {
  if (config === SAVING) return SAVING_MEMORY;
  return config === "DesktopChat.cfg" || config === QUESTIONS ? SAFETY_MEMORY : LIVENESS_MEMORY;
}

interface Fault {
  readonly ruleOff: string;
  readonly caughtBy: string;
  readonly config?: DesignConfig;
}

const FAULTS: readonly Fault[] = [
  { ruleOff: "accept-once", caughtBy: "RepliedAtMostOnce" },
  { ruleOff: "removed-stays-removed", caughtBy: "RemovedStaysRemoved" },
  { ruleOff: "remove-takes-one", caughtBy: "OneRemoveTakesOne" },
  {
    ruleOff: "retried-turn-goes-first",
    caughtBy: "TurnKeepsItsCards",
    config: QUESTIONS,
  },
  { ruleOff: "remove-keeps-the-turn", caughtBy: "TurnKeepsItsCards" },
  { ruleOff: "keep-what-waits", caughtBy: "NothingIsLost" },
  { ruleOff: "window-keeps-the-remove", caughtBy: "RemoveArrives", config: PROGRESS },
  { ruleOff: "answer-names-the-question", caughtBy: "AnswerHadSeenTheQuestion" },
  {
    ruleOff: "answer-names-which-question",
    caughtBy: "AnswerHadSeenTheQuestion",
    config: QUESTIONS,
  },
  { ruleOff: "one-reply-at-a-time", caughtBy: "OneReplyAtATime" },
  { ruleOff: "go-in-order", caughtBy: "InOrder" },
  { ruleOff: "close-stored-turns", caughtBy: "RepliedAtMostOnce" },
  { ruleOff: "quit-means-stopped", caughtBy: "QuitNeverRestarts" },
  { ruleOff: "stopped-holds-the-queue", caughtBy: "StoppedHoldsTheQueue" },
  { ruleOff: "stopped-waits-for-retry", caughtBy: "OnlyRetryRestarts" },
  { ruleOff: "check-the-ai-again", caughtBy: "WaitingGoes", config: PROGRESS },
  { ruleOff: "read-the-limit-again", caughtBy: "WaitingGoes", config: PROGRESS },
  { ruleOff: "coach-process-sends", caughtBy: "WaitingGoes", config: PROGRESS },
  { ruleOff: "cards-never-block", caughtBy: "WaitingGoes", config: PROGRESS },
  { ruleOff: "only-the-answer-closes", caughtBy: "OnlyTheAnswerCloses" },
  { ruleOff: "first-answer-counts", caughtBy: "OneAnswer" },
  { ruleOff: "waiting-option-can-go", caughtBy: "DeleteIsNeverStuck" },
  { ruleOff: "one-card-per-turn", caughtBy: "OneCardPerTurn" },
  { ruleOff: "only-a-press-applies", caughtBy: "OnlyAPressApplies" },
  { ruleOff: "stop-ends-the-check", caughtBy: "CheckLivesInsideTheReply" },
  { ruleOff: "check-has-a-limit", caughtBy: "EveryReplyEnds", config: PROGRESS },
  { ruleOff: "stop-removes-half-cards", caughtBy: "NoHalfCard" },
  { ruleOff: "commit-before-store", caughtBy: "StoredReplyHasItsCard" },
  { ruleOff: "card-after-the-turn", caughtBy: "CardComesAfterItsReply" },
  { ruleOff: "post-before-close", caughtBy: "NoHiddenWorkout" },
  { ruleOff: "start-posts-the-card", caughtBy: "NoHiddenWorkout" },
  { ruleOff: "leaving-posts-the-card", caughtBy: "NoHiddenWorkout" },
  { ruleOff: "one-workout-card", caughtBy: "OneWorkoutCard" },
  { ruleOff: "card-only-writes", caughtBy: "NoUnreviewedWrite" },
  { ruleOff: "send-names-the-version", caughtBy: "NoUnreviewedWrite" },
  { ruleOff: "send-takes-the-account", caughtBy: "OnlyTheRightAccount" },
  { ruleOff: "look-checks-the-account", caughtBy: "NoDuplicateWrite" },
  { ruleOff: "dismiss-looks-first", caughtBy: "NotSentIsTrue" },
  { ruleOff: "request-keeps-the-card", caughtBy: "CardWaitsForTheAthlete" },
  { ruleOff: "each-write-checks-the-account", caughtBy: "OnlyTheRightAccount" },
  { ruleOff: "probe-before-writing-again", caughtBy: "NoDuplicateWrite" },
  { ruleOff: "sent-needs-an-answer", caughtBy: "SentIsTrue" },
  { ruleOff: "send-needs-no-window", caughtBy: "EverySendEnds", config: CARD_PROGRESS },
  { ruleOff: "expired-is-never-sent", caughtBy: "ExpiredIsNeverSent" },
  { ruleOff: "unsure-can-close", caughtBy: "NoDeadEndCard" },
  { ruleOff: "delete-waits-for-messages", caughtBy: "NothingErasedUnanswered" },
  { ruleOff: "delete-waits-for-options", caughtBy: "NothingErasedUnanswered" },
  { ruleOff: "delete-closes-workouts", caughtBy: "NoHiddenWorkout" },
  { ruleOff: "delete-keeps-plan-change", caughtBy: "PlanChangeWaitsForTheAthlete" },
  { ruleOff: "close-old-check", caughtBy: "OldCheckIsGone" },
  { ruleOff: "tell-every-change", caughtBy: "EveryChangeIsTold" },
  { ruleOff: "count-the-changes", caughtBy: "WindowShowsTheTruth" },
  { ruleOff: "tick-shows-a-gap", caughtBy: "WindowCatchesUp", config: PROGRESS },
  { ruleOff: "approve-names-the-draft", caughtBy: "ApprovedDraftWasShown" },
  { ruleOff: "keep-the-reply", caughtBy: "FinishedIsNotAskedAgain", config: SAVING },
  { ruleOff: "retry-only-saves", caughtBy: "FinishedIsNotAskedAgain", config: SAVING },
  { ruleOff: "forget-after-saving", caughtBy: "SavedAtMostOnce", config: SAVING },
  { ruleOff: "close-saved-turns", caughtBy: "SavedAtMostOnce", config: SAVING },
  { ruleOff: "one-save-at-a-time", caughtBy: "DiscardedIsNeverSaved", config: SAVING },
  { ruleOff: "save-only-this-turn", caughtBy: "DiscardedIsNeverSaved", config: SAVING },
  { ruleOff: "send-in-order", caughtBy: "LaterMessagesWait", config: SAVING },
  { ruleOff: "unsaved-holds-the-queue", caughtBy: "LaterMessagesWait", config: SAVING },
  { ruleOff: "save-again-without-a-press", caughtBy: "KeptReplyEnds", config: SAVING },
  { ruleOff: "saving-wakes-the-queue", caughtBy: "NextMessageGoes", config: SAVING },
];

type Outcome = "holds" | "breaks";

interface TlcRun {
  readonly outcome: Outcome;
  readonly broken: string;
  readonly generated: string;
  readonly distinct: string;
  readonly depth: string;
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
        `unknown argument ${argument}; use --only design|faults|<config>|<rule>, --trace or --facts`,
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

function faultConfig(fault: Fault): string {
  const design = readFileSync(join(modelDir, fault.config ?? "DesktopChat.cfg"), "utf8");
  const [constants = "", checks = ""] = design.split("SPECIFICATION Spec");
  const broken = constants.replace("Without = {}", `Without = {"${fault.ruleOff}"}`);
  if (broken === constants) throw new Error("the design config takes a rule out");
  const named = new RegExp(`^\\s+${fault.caughtBy}$`, "m");
  if (!named.test(checks)) throw new Error(`the design config does not check ${fault.caughtBy}`);
  const invariants = checks.split("PROPERTIES")[0] ?? "";
  const keyword = named.test(invariants) ? "INVARIANT" : "PROPERTY";
  return `${broken}SPECIFICATION Spec\n${keyword} ${fault.caughtBy}\nCHECK_DEADLOCK FALSE\n`;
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
  module: string,
  config: string,
  livenessCheck: "default" | "final",
  memory: readonly string[],
): TlcRun {
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(modelDir, `${module}.tla`), join(dir, `${module}.tla`));
  writeFileSync(join(dir, `${module}.cfg`), config);
  const workers = String(Math.min(6, availableParallelism()));
  const result = spawnSync(
    java,
    [
      ...memory,
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-workers",
      workers,
      "-cleanup",
      "-lncheck",
      livenessCheck,
      "-metadir",
      join(dir, "states"),
      "-config",
      `${module}.cfg`,
      `${module}.tla`,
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
    `${ok ? "ok      " : "MISMATCH"}  ${name}: ${expected}; ${run.distinct} distinct states, ${run.generated} generated, depth ${run.depth}\n`,
  );
}

function reportFacts(): void {
  const changed = checkFacts(FAULTS.map(({ ruleOff }) => ruleOff));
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
  const designs = DESIGN_CONFIGS.filter(
    (name) => only === undefined || only === "design" || only === name,
  );
  const faults = FAULTS.filter(
    (fault) => only === undefined || only === "faults" || fault.ruleOff === only,
  );
  if (designs.length + faults.length === 0) throw new Error(`nothing is named ${only}`);
  let mismatches = 0;
  for (const name of designs) {
    const run = runTlc(
      java,
      jar,
      join(workDir, name),
      moduleOf(name),
      readFileSync(join(modelDir, name), "utf8"),
      "final",
      memoryOf(name),
    );
    const ok = run.outcome === "holds";
    if (!ok) mismatches += 1;
    report(ok, name, ok ? "all rules on, no violation" : `${run.broken} is violated`, run);
    if (!ok) process.stdout.write(`${traceOf(run.output)}\n`);
  }
  for (const fault of faults) {
    const name = `${fault.ruleOff}-${fault.caughtBy}`;
    const run = runTlc(
      java,
      jar,
      join(workDir, name),
      moduleOf(fault.config ?? "DesktopChat.cfg"),
      faultConfig(fault),
      "default",
      fault.config === SAVING ? SAVING_MEMORY : LIVENESS_MEMORY,
    );
    const ok = run.outcome === "breaks";
    if (!ok) mismatches += 1;
    report(ok, `without ${fault.ruleOff}`, `${fault.caughtBy} ${run.outcome}`, run);
    if (trace) process.stdout.write(`${traceOf(run.output)}\n\n`);
  }
  rmSync(workDir, { recursive: true, force: true });
  process.stdout.write(
    mismatches === 0
      ? `\nTLC ${TLC_VERSION}: every result is the expected one.\n`
      : `\n${mismatches} result(s) are not what the design expects.\n`,
  );
  if (mismatches > 0) process.exitCode = 1;
}

await main();
