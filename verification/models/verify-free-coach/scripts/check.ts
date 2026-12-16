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
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const modelDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "model");
const MODEL = "FreeCoach";

const TLC_VERSION = "1.7.4";
const TLC_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLC_VERSION}/tla2tools.jar`;
const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const TLC_TIMEOUT_MS = 5 * 60 * 1000;

/** For each design rule that is taken out: the property that must break. */
const FAULTS: readonly (readonly [ruleOff: string, caughtBy: string])[] = [
  ["sign-out-removes-the-key", "NoKeyAfterLeaving"],
  ["switch-removes-the-key", "NoKeyAfterLeaving"],
  ["erase-removes-the-key", "NoKeyAfterLeaving"],
  ["keep-the-key-until-erased", "EraseKeepsTheKeyUntilErased"],
  ["check-the-marker", "EachEventOncePerGrant"],
  ["rotation-keeps-the-markers", "EachEventOncePerGrant"],
  ["sign-out-keeps-the-markers", "EachEventOncePerGrant"],
  ["erase-keeps-the-markers", "EachEventOncePerGrant"],
  ["no-free-route-for-free-coach", "NoOfferForFreeCoach"],
  ["connect-hides-the-offer", "NoOfferForFreeCoach"],
  ["one-sign-in", "OneSignInAtATime"],
  ["delete-waits-for-the-sign-in", "OneSignInAtATime"],
  ["clear-the-key-last", "FailedSwitchKeepsFreeCoach"],
  ["a-stopped-switch-goes-back", "FailedSwitchKeepsFreeCoach"],
  ["a-403-is-not-a-401", "No403MeansAnotherDevice"],
  ["a-refused-read-fails-the-reply", "No403MeansAnotherDevice"],
  ["read-the-key-first", "OutOfCreditsNeedsAThinRead"],
  ["only-a-thin-read-runs-out", "OutOfCreditsNeedsAThinRead"],
  ["turns-go-to-openrouter", "NoChatToCredits"],
  ["catalog-read-carries-no-chat", "NoChatToCredits"],
  ["a-thin-rotation-runs-out", "NoWorkingAtTheLineAfterSignIn"],
  ["a-balance-read-keeps-out-of-credits", "OutOfCreditsStaysOut"],
  ["no-credits-keeps-the-selected-lane", "SignInKeepsTheSelectedLane"],
  ["a-thin-rotation-keeps-the-selected-lane", "SignInKeepsTheSelectedLane"],
  ["key-read-times-out", "WaitingGoes"],
  ["sign-in-times-out", "FlowsEnd"],
  ["erase-times-out", "FlowsEnd"],
];

type Outcome = "holds" | "breaks";

interface TlcRun {
  readonly outcome: Outcome;
  readonly broken: string;
  readonly distinct: string;
  readonly generated: string;
  readonly traceLength: number;
  readonly seconds: number;
  readonly output: string;
}

function parseOptions(argv: readonly string[]): {
  readonly only: string | undefined;
  readonly trace: boolean;
} {
  let only: string | undefined;
  let trace = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--only") {
      only = argv[++index];
      if (only === undefined || only.startsWith("--"))
        throw new Error("--only needs a name: design, faults, a rule or a property");
    } else if (argument === "--trace") trace = true;
    else
      throw new Error(
        `unknown argument ${argument}; use --only design|faults|<rule>|<property>, or --trace`,
      );
  }
  return { only, trace };
}

function checkTlc(bytes: Buffer, source: string): void {
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== TLC_SHA256)
    throw new Error(`${source} is not TLC ${TLC_VERSION} (sha256 ${digest})`);
}

async function tlaTools(): Promise<string> {
  const configured = process.env.TLA2TOOLS;
  const jar =
    configured ?? join(homedir(), ".cache", "enduragent-verify", `tla2tools-${TLC_VERSION}.jar`);
  if (existsSync(jar)) {
    checkTlc(readFileSync(jar), jar);
    return jar;
  }
  if (configured !== undefined) throw new Error(`TLA2TOOLS points at ${jar}, which does not exist`);
  const response = await fetch(TLC_URL);
  if (!response.ok)
    throw new Error(`downloading TLC ${TLC_VERSION} failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  checkTlc(bytes, TLC_URL); // a bad download never reaches the cache
  mkdirSync(dirname(jar), { recursive: true });
  writeFileSync(jar, bytes);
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

function designConfig(): string {
  return readFileSync(join(modelDir, `${MODEL}.cfg`), "utf8");
}

/** The design config with one rule taken out, checking only the property that must break. */
function faultConfig(ruleOff: string, caughtBy: string): string {
  const [constants = "", checks = ""] = designConfig().split("SPECIFICATION Spec");
  const broken = constants.replace("Without = {}", `Without = {"${ruleOff}"}`);
  if (broken === constants) throw new Error("the design config takes a rule out");
  const named = new RegExp(`^\\s+${caughtBy}$`, "m");
  if (!named.test(checks)) throw new Error(`${MODEL}.cfg does not check ${caughtBy}`);
  const invariants = checks.split("PROPERTIES")[0] ?? "";
  const keyword = named.test(invariants) ? "INVARIANT" : "PROPERTY";
  return `${broken}SPECIFICATION Spec\n${keyword} ${caughtBy}\nCHECK_DEADLOCK FALSE\n`;
}

function brokenRule(output: string, caughtBy: string): string | undefined {
  return (
    /Invariant (\w+) is violated/.exec(output)?.[1] ??
    /Action property (\w+) is violated/.exec(output)?.[1] ??
    (output.includes("Temporal properties were violated") ? caughtBy : undefined)
  );
}

function runTlc(java: string, jar: string, dir: string, config: string, caughtBy: string): TlcRun {
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(modelDir, `${MODEL}.tla`), join(dir, `${MODEL}.tla`));
  writeFileSync(join(dir, `${MODEL}.cfg`), config);
  const started = Date.now();
  const result = spawnSync(
    java,
    [
      "-Xmx2g",
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-workers",
      "1", // one worker and a fixed fingerprint keep counts and traces the same on every run
      "-fp",
      "1",
      "-cleanup",
      "-metadir",
      join(dir, "states"),
      "-config",
      `${MODEL}.cfg`,
      `${MODEL}.tla`,
    ],
    { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: TLC_TIMEOUT_MS },
  );
  if (result.error !== undefined)
    throw new Error(`TLC did not run in ${dir}: ${result.error.message}`);
  const output = `${result.stdout}${result.stderr}`;
  const counts = [...output.matchAll(/([\d,]+) states generated.*?, ([\d,]+) distinct/g)].at(-1);
  const broken = brokenRule(output, caughtBy);
  if (
    broken === undefined &&
    !output.includes("Model checking completed. No error has been found.")
  )
    throw new Error(`TLC did not finish in ${dir}\n${output.slice(-3000)}`);
  const steps = [...output.matchAll(/^State (\d+):/gm)].map((match) => Number(match[1]));
  return {
    outcome: broken === undefined ? "holds" : "breaks",
    broken: broken ?? "",
    distinct: counts?.[2] ?? "?",
    generated: counts?.[1] ?? "?",
    traceLength: steps.length === 0 ? 0 : Math.max(...steps),
    seconds: Math.round((Date.now() - started) / 1000),
    output,
  };
}

function traceOf(output: string): string {
  const start = output.indexOf("State 1:");
  const end = output.search(/\n\d+ states generated/);
  return start < 0 ? output : output.slice(start, end < 0 ? undefined : end).trim();
}

/** Runs the design and the planted breaks in workDir; returns how many results were not the expected one. */
function runAll(
  java: string,
  jar: string,
  workDir: string,
  design: boolean,
  faults: typeof FAULTS,
  trace: boolean,
): number {
  let mismatches = 0;
  if (design) {
    const run = runTlc(java, jar, join(workDir, "design"), designConfig(), "a liveness property");
    const ok = run.outcome === "holds";
    if (!ok) mismatches += 1;
    process.stdout.write(
      `${ok ? "ok      " : "MISMATCH"}  ${MODEL}: ${ok ? "every rule on, no violation" : `${run.broken} is violated`}; ` +
        `${run.distinct} distinct states, ${run.generated} generated, ${run.seconds} s\n`,
    );
    if (!ok) process.stdout.write(`${traceOf(run.output)}\n`);
  }
  for (const [ruleOff, caughtBy] of faults) {
    const run = runTlc(
      java,
      jar,
      join(workDir, `${ruleOff}-${caughtBy}`),
      faultConfig(ruleOff, caughtBy),
      caughtBy,
    );
    const ok = run.outcome === "breaks" && run.broken === caughtBy;
    if (!ok) mismatches += 1;
    process.stdout.write(
      `${ok ? "ok      " : "MISMATCH"}  without ${ruleOff}: ${caughtBy} ${run.outcome}; ` +
        `trace of ${run.traceLength} states, ${run.distinct} distinct states, ${run.seconds} s\n`,
    );
    if (trace) process.stdout.write(`${traceOf(run.output)}\n\n`);
  }
  return mismatches;
}

async function main(): Promise<void> {
  const { only, trace } = parseOptions(process.argv.slice(2));
  const java = javaBinary();
  const jar = await tlaTools();
  const design = only === undefined || only === "design";
  const faults = FAULTS.filter(
    ([ruleOff, caughtBy]) =>
      only === undefined || only === "faults" || only === ruleOff || only === caughtBy,
  );
  if (!design && faults.length === 0) throw new Error(`nothing is named ${only}`);
  const started = Date.now();
  const workDir = mkdtempSync(join(tmpdir(), "free-coach-"));
  let mismatches: number;
  try {
    mismatches = runAll(java, jar, workDir, design, faults, trace);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
  process.stdout.write(
    mismatches === 0
      ? `\nTLC ${TLC_VERSION}: every result is the expected one, after ${Math.round((Date.now() - started) / 1000)} s.\n`
      : `\n${mismatches} result(s) are not what the design expects.\n`,
  );
  if (mismatches > 0) process.exitCode = 1;
}

await main();
