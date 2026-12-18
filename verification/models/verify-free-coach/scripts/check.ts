// Checks model/FreeCoach.tla with TLC 1.7.4 and links it to the Free Coach code.
//
//   node verification/models/verify-free-coach/scripts/check.ts
//   node verification/models/verify-free-coach/scripts/check.ts --only link|design|faults|<rule>|<property> [--trace]
//   node verification/models/verify-free-coach/scripts/check.ts --confirm
//
// Exit 0: the code link holds, the design holds, and every planted break is caught.
// Exit 1: a result is not the expected one.
// Exit 2: Java, TLC or the built packages are missing.
// Exit 3: STALE: covered code changed since the sync commit (references/code-sync.json).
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
import { COVERED } from "./facts.ts";
import { AnchorLost, compareSteps, fingerprints, modelSteps, runGuards, runTable } from "./link.ts";
import { ReducerMissing, loadReducer } from "./reducer.ts";

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(skillRoot, "../../..");
const modelDir = join(skillRoot, "model");
const syncPath = join(skillRoot, "references", "code-sync.json");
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
  ["a-kept-lane-fires-nothing", "SignInKeepsTheSelectedLane"],
  ["erase-keeps-another-lane", "ErasedKeepsAnotherLane"],
  ["other-device-waits-for-the-athlete", "OtherDeviceWaitsForTheAthlete"],
  ["drop-an-old-key-answer", "OtherDeviceHasNoWorkingKey"],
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

interface Options {
  readonly only: string | undefined;
  readonly trace: boolean;
  readonly confirm: boolean;
}

function parseOptions(argv: readonly string[]): Options {
  let only: string | undefined;
  let trace = false;
  let confirm = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--only") {
      only = argv[++index];
      if (only === undefined || only.startsWith("--"))
        throw new Error("--only needs a name: link, design, faults, a rule or a property");
    } else if (argument === "--trace") trace = true;
    else if (argument === "--confirm") confirm = true;
    else
      throw new Error(
        `unknown argument ${argument}; use --only link|design|faults|<rule>|<property>, --trace, or --confirm`,
      );
  }
  if (confirm && only !== undefined)
    throw new Error("--confirm checks everything; run it without --only");
  return { only, trace, confirm };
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

function javaBinary(): string | undefined {
  const java = process.env.JAVA ?? "java";
  return spawnSync(java, ["-version"], { encoding: "utf8" }).status === 0 ? java : undefined;
}

function designConfig(): string {
  return readFileSync(join(modelDir, `${MODEL}.cfg`), "utf8");
}

/** The design config with rules taken out; with a property, it checks only that property. */
function configWithout(rules: readonly string[], caughtBy?: string): string {
  const [constants = "", checks = ""] = designConfig().split("SPECIFICATION Spec");
  const without = rules.map((rule) => `"${rule}"`).join(", ");
  const broken = constants.replace("Without = {}", `Without = {${without}}`);
  if (broken === constants) throw new Error("the design config takes a rule out");
  if (caughtBy === undefined) return `${broken}SPECIFICATION Spec${checks}`;
  const named = new RegExp(`^\\s+${caughtBy}$`, "m");
  if (!named.test(checks)) throw new Error(`${MODEL}.cfg does not check ${caughtBy}`);
  const invariants = checks.split("PROPERTIES")[0] ?? "";
  const keyword = named.test(invariants) ? "INVARIANT" : "PROPERTY";
  return `${broken}SPECIFICATION Spec\n${keyword} ${caughtBy}\nCHECK_DEADLOCK FALSE\n`;
}

/** The design config that checks only TypeOK, for TLC's state graph. */
function graphConfig(): string {
  const [constants = ""] = designConfig().split("SPECIFICATION Spec");
  return `${constants}SPECIFICATION Spec\nINVARIANT TypeOK\nCHECK_DEADLOCK FALSE\n`;
}

function brokenRule(output: string, caughtBy: string): string | undefined {
  return (
    /Invariant (\w+) is violated/.exec(output)?.[1] ??
    /Action property (\w+) is violated/.exec(output)?.[1] ??
    (output.includes("Temporal properties were violated") ? caughtBy : undefined)
  );
}

function runTlc(
  java: string,
  jar: string,
  dir: string,
  config: string,
  caughtBy: string,
  extra: readonly string[] = [],
): TlcRun {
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
      ...extra,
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

const say = (ok: boolean, text: string): void => {
  process.stdout.write(`${ok ? "ok      " : "MISMATCH"}  ${text}\n`);
};

/** Links the model to the code. Returns how many results were not the expected one. */
async function runLink(
  java: string,
  jar: string,
  workDir: string,
  trace: boolean,
): Promise<number> {
  const reducer = await loadReducer(repoRoot);
  const table = runTable(reducer);
  const guards = runGuards(repoRoot);
  const graphDir = join(workDir, "graph");
  runTlc(java, jar, graphDir, graphConfig(), "TypeOK", [
    "-dump",
    "dot,actionlabels",
    join(graphDir, "graph"),
  ]);
  const graph = modelSteps(readFileSync(join(graphDir, "graph.dot"), "utf8"));
  const tla = readFileSync(join(modelDir, `${MODEL}.tla`), "utf8");
  const steps = compareSteps(tla, graph, table, guards);
  let mismatches = table.mismatches.length + guards.failed.length + steps.length;

  say(
    table.mismatches.length === 0,
    `reducer table: ${table.compared} of ${table.cells} cells compared with the model, ` +
      `${table.mismatches.length} differ; ${table.steps.size} model steps expected`,
  );
  for (const line of table.mismatches.slice(0, trace ? undefined : 20))
    process.stdout.write(`          ${line}\n`);
  if (!trace && table.mismatches.length > 20)
    process.stdout.write(
      `          ... and ${table.mismatches.length - 20} more (--trace shows all)\n`,
    );
  if (trace)
    for (const [why, count] of table.reasons)
      process.stdout.write(`          left out (${count}): ${why}\n`);
  say(
    guards.failed.length === 0,
    `guards: ${guards.rules.size} rules read from the code, ${guards.failed.length} broken`,
  );
  for (const line of guards.failed) process.stdout.write(`          ${line}\n`);
  say(
    steps.length === 0,
    `step list: ${graph.size} steps in TLC's state graph, ${steps.length} not linked`,
  );
  for (const line of steps) process.stdout.write(`          ${line}\n`);

  const broken = [...new Set([...table.broken, ...guards.broken])].sort();
  if (broken.length > 0) {
    const run = runTlc(
      java,
      jar,
      join(workDir, "code"),
      configWithout(broken),
      "a liveness property",
    );
    const caught = run.outcome === "breaks";
    if (!caught) mismatches += 1;
    process.stdout.write(
      `${caught ? "BREAKS  " : "MISMATCH"}  the code drops ${broken.join(", ")}: ` +
        `${caught ? `${run.broken} breaks, trace of ${run.traceLength} states` : "no property breaks"}\n`,
    );
    if (caught && trace) process.stdout.write(`${traceOf(run.output)}\n`);
  }
  return mismatches;
}

/** Runs the design and the planted breaks in workDir; returns how many results were not the expected one. */
function runModel(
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
    say(
      ok,
      `${MODEL}: ${ok ? "every rule on, no violation" : `${run.broken} is violated`}; ` +
        `${run.distinct} distinct states, ${run.generated} generated, ${run.seconds} s`,
    );
    if (!ok) process.stdout.write(`${traceOf(run.output)}\n`);
  }
  for (const [ruleOff, caughtBy] of faults) {
    const run = runTlc(
      java,
      jar,
      join(workDir, `${ruleOff}-${caughtBy}`),
      configWithout([ruleOff], caughtBy),
      caughtBy,
    );
    const ok = run.outcome === "breaks" && run.broken === caughtBy;
    if (!ok) mismatches += 1;
    say(
      ok,
      `without ${ruleOff}: ${caughtBy} ${run.outcome}; ` +
        `trace of ${run.traceLength} states, ${run.distinct} distinct states, ${run.seconds} s`,
    );
    if (trace) process.stdout.write(`${traceOf(run.output)}\n\n`);
  }
  return mismatches;
}

interface Sync {
  syncCommit: string;
  fingerprints: Record<string, string>;
}

const git = (...args: string[]): string =>
  spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" }).stdout?.trim() ?? "";

function readSync(): Sync {
  if (!existsSync(syncPath)) return { syncCommit: "none", fingerprints: {} };
  return JSON.parse(readFileSync(syncPath, "utf8")) as Sync;
}

async function main(): Promise<number> {
  const { only, trace, confirm } = parseOptions(process.argv.slice(2));
  const link = only === undefined || only === "link";
  const design = only === undefined || only === "design";
  const faults = FAULTS.filter(
    ([ruleOff, caughtBy]) =>
      only === undefined || only === "faults" || only === ruleOff || only === caughtBy,
  );
  if (!link && !design && faults.length === 0) throw new Error(`nothing is named ${only}`);

  let current: Record<string, string>;
  try {
    current = fingerprints(repoRoot);
  } catch (error) {
    if (!(error instanceof AnchorLost)) throw error;
    process.stderr.write(
      `STALE: ${error.message}. The code moved; read it again, then update scripts/facts.ts.\n`,
    );
    return 3;
  }
  const sync = readSync();
  const changed = Object.keys(current).filter((key) => sync.fingerprints[key] !== current[key]);

  const java = javaBinary();
  if (java === undefined) {
    process.stderr.write(
      "No Java runtime found. Install Java 11 or newer, or set JAVA to its java binary.\n",
    );
    return 2;
  }
  const jar = await tlaTools();
  const started = Date.now();
  const workDir = mkdtempSync(join(tmpdir(), "free-coach-"));
  let mismatches = 0;
  try {
    if (link) mismatches += await runLink(java, jar, workDir, trace);
    mismatches += runModel(java, jar, workDir, design, faults, trace);
  } catch (error) {
    if (error instanceof ReducerMissing) {
      process.stderr.write(`${error.message}\n`);
      return 2;
    }
    if (error instanceof AnchorLost) {
      process.stderr.write(
        `STALE: ${error.message}. The code moved; read it again, then update scripts/facts.ts.\n`,
      );
      return 3;
    }
    throw error;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
  const seconds = Math.round((Date.now() - started) / 1000);

  const stale = (): void => {
    process.stderr.write(`STALE: covered code changed since sync commit ${sync.syncCommit}:\n`);
    for (const key of changed) process.stderr.write(`  ${key}\n`);
    process.stderr.write(
      "Read each change against model/FreeCoach.tla and scripts/facts.ts, then run with --confirm.\n",
    );
  };
  if (mismatches > 0) {
    process.stdout.write(`\n${mismatches} result(s) are not what the design expects.\n`);
    if (link && changed.length > 0 && !confirm) stale();
    return 1;
  }
  process.stdout.write(
    `\nTLC ${TLC_VERSION}: every result is the expected one, after ${seconds} s.\n`,
  );
  if (confirm) {
    const files = [...new Set(COVERED.map(([file]) => file))];
    const dirty = git("status", "--porcelain", "--", ...files);
    if (dirty !== "") {
      process.stderr.write(`Commit the covered code first, then run --confirm:\n${dirty}\n`);
      return 1;
    }
    const next: Sync = { syncCommit: git("rev-parse", "--short=9", "HEAD"), fingerprints: current };
    mkdirSync(dirname(syncPath), { recursive: true });
    writeFileSync(syncPath, `${JSON.stringify(next, null, 2)}\n`);
    process.stdout.write(
      `Recorded ${Object.keys(current).length} fingerprints at ${next.syncCommit}.\n`,
    );
    return 0;
  }
  if (link && changed.length > 0) {
    stale();
    return 3;
  }
  process.stdout.write(`Model and code agree as of sync commit ${sync.syncCommit}.\n`);
  return 0;
}

process.exitCode = await main();
