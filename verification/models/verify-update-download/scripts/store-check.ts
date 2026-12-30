// Model-checks the update path of a Microsoft Store install: model/StoreAsk.tla and
// model/StoreInstall.tla, with the facts of scripts/store-facts.ts and the runs of
// scripts/store-runs.ts. check.ts calls this file, so it has no command of its own.
import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Source } from "./facts.ts";
import { STORE_ASK_FACTS, STORE_INSTALL_FACTS, type StoreFact } from "./store-facts.ts";
import {
  ASK_RULES,
  ASK_STEPS,
  INSTALL_IN_THE_END,
  INSTALL_RULES,
  STORE_RUNS,
  type StoreModule,
  type StoreRun,
} from "./store-runs.ts";

const PARALLEL_RUNS = 4;

type Constants = Readonly<Record<string, boolean | string>>;

interface TraceStep {
  readonly action: string;
  readonly changes: readonly string[];
}

interface StoreRunResult {
  readonly run: StoreRun;
  readonly outcome: "holds" | "breaks" | "error";
  readonly rule: string | undefined;
  readonly states: number;
  readonly trace: readonly TraceStep[];
  readonly end: string | undefined;
  readonly output: string;
}

export interface StoreCheckInput {
  readonly source: Source;
  readonly java: string;
  readonly jar: string;
  readonly modelDir: string;
  readonly runRoot: string;
  readonly traceRule?: string;
}

const FACTS: Readonly<Record<StoreModule, readonly StoreFact<string>[]>> = {
  StoreAsk: STORE_ASK_FACTS,
  StoreInstall: STORE_INSTALL_FACTS,
};
const WORLD: Readonly<Record<StoreModule, Constants>> = {
  StoreAsk: { CanCalm: false, StepOneFails: false, StepOneDownloadFails: false },
  StoreInstall: { Platform: "win32" },
};
const FULL_RULES: Readonly<Record<StoreModule, readonly [string, string, string]>> = {
  StoreAsk: ["Safe", ASK_RULES.join(" "), ASK_STEPS.join(" ")],
  StoreInstall: ["Spec", INSTALL_RULES.join(" "), INSTALL_IN_THE_END.join(" ")],
};

const literal = (value: boolean | string): string =>
  typeof value === "string" ? JSON.stringify(value) : value ? "TRUE" : "FALSE";

function configText(
  constants: Constants,
  spec: string,
  invariants: string,
  properties: string,
): string {
  return [
    "CONSTANTS",
    ...Object.entries(constants).map(([name, value]) => `  ${name} = ${literal(value)}`),
    `SPECIFICATION ${spec}`,
    "CHECK_DEADLOCK FALSE",
    ...(invariants === "" ? [] : [`INVARIANTS ${invariants}`]),
    ...(properties === "" ? [] : [`PROPERTIES ${properties}`]),
    "",
  ].join("\n");
}

function parseTrace(output: string): Pick<StoreRunResult, "trace" | "end"> {
  const trace: TraceStep[] = [];
  let before = new Map<string, string>();
  for (const chunk of output.split(/\n(?=State \d+: )/).slice(1)) {
    if (/^State \d+: Stuttering/.test(chunk)) break;
    const action = /^State \d+: <(\w+)(\([^)]*\))?/.exec(chunk);
    const now = new Map<string, string>();
    let name: string | undefined;
    for (const line of chunk.split("\n").slice(1)) {
      const assignment = /^\/\\ (\w+) = (.*)$/.exec(line);
      if (assignment !== null) {
        name = assignment[1] ?? "";
        now.set(name, assignment[2] ?? "");
      } else if (name !== undefined && line.startsWith(" ")) {
        now.set(name, `${now.get(name)} ${line.trim()}`);
      } else break;
    }
    trace.push({
      action: action === null ? "Start" : `${action[1]}${action[2] ?? ""}`,
      changes: [...now]
        .filter(([key, value]) => before.size > 0 && before.get(key) !== value)
        .map(([key, value]) => `${key} = ${value}`),
    });
    before = now;
  }
  const back = /Back to state (\d+)/.exec(output)?.[1];
  if (back !== undefined) return { trace, end: `then again from step ${back}` };
  const stops = /State \d+: Stuttering/.test(output);
  return { trace, end: stops ? "then nothing more happens" : undefined };
}

function brokenRule(output: string, run: StoreRun, model: string): string | undefined {
  const invariant = /Invariant (\w+) is violated/.exec(output)?.[1];
  if (invariant !== undefined) return invariant;
  const step = /Action property (.*?) is violated/.exec(output)?.[1];
  if (step !== undefined) {
    const line = /^line (\d+)/.exec(step)?.[1];
    if (line === undefined) return step;
    const above = model.split("\n").slice(0, Number(line)).toReversed();
    return above.map((text) => /^(\w+) ==/.exec(text)?.[1]).find((name) => name !== undefined);
  }
  return /Temporal properties were violated/.test(output) ? run.properties.join(" ") : undefined;
}

function runTlc(input: StoreCheckInput, run: StoreRun, constants: Constants) {
  const work = join(input.runRoot, run.name);
  mkdirSync(work, { recursive: true });
  const model = join(input.modelDir, `${run.module}.tla`);
  copyFileSync(model, join(work, `${run.module}.tla`));
  writeFileSync(
    join(work, `${run.module}.cfg`),
    configText(constants, run.spec, run.invariants.join(" "), run.properties.join(" ")),
  );
  const args = [
    "-XX:+UseSerialGC",
    "-Xmx3g",
    `-Djava.io.tmpdir=${work}`,
    "-cp",
    input.jar,
    "tlc2.TLC",
    "-workers",
    "1",
    "-fp",
    "0",
    "-cleanup",
    "-metadir",
    join(work, "states"),
    "-config",
    `${run.module}.cfg`,
    `${run.module}.tla`,
  ];
  return new Promise<StoreRunResult>((resolve) => {
    execFile(
      input.java,
      args,
      { cwd: work, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
      (_error, stdout, stderr) => {
        const output = `${stdout}${stderr}`;
        writeFileSync(join(work, "tlc.out"), output);
        const clean = output.includes("Model checking completed. No error has been found.");
        const rule = clean ? undefined : brokenRule(output, run, readFileSync(model, "utf8"));
        const states = [...output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? "0";
        resolve({
          run,
          outcome: clean ? "holds" : rule === undefined ? "error" : "breaks",
          rule,
          states: Number(states.replaceAll(",", "")),
          ...(clean ? { trace: [], end: undefined } : parseTrace(output)),
          output,
        });
      },
    );
  });
}

async function runAll(
  input: StoreCheckInput,
  runs: readonly StoreRun[],
  constantsOf: (run: StoreRun) => Constants,
): Promise<readonly StoreRunResult[]> {
  const waiting = [...runs.entries()];
  const results: StoreRunResult[] = [];
  const work = async (): Promise<void> => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const [index, run] = next;
      results[index] = await runTlc(input, run, constantsOf(run));
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_RUNS }, work));
  return results;
}

function printTrace(result: StoreRunResult, showChanges: boolean): void {
  result.trace.forEach((step, index) => {
    console.log(`    ${index + 1}. ${step.action}`);
    if (showChanges) for (const change of step.changes) console.log(`         ${change}`);
  });
  if (result.end !== undefined) console.log(`    ${result.end}`);
}

function readFacts(source: Source): Readonly<Record<StoreModule, Constants>> {
  const read = (module: StoreModule): Constants =>
    Object.fromEntries(FACTS[module].map((fact) => [fact.name, fact.read(source)]));
  return { StoreAsk: read("StoreAsk"), StoreInstall: read("StoreInstall") };
}

function configDrift(modelDir: string, facts: Constants, module: StoreModule): string[] {
  const [spec, invariants, properties] = FULL_RULES[module];
  const world = module === "StoreAsk" ? { ...WORLD.StoreAsk, CanCalm: true } : WORLD.StoreInstall;
  const expected = configText({ ...world, ...facts }, spec, invariants, properties);
  const path = join(modelDir, `${module}.cfg`);
  if (readFileSync(path, "utf8") === expected) return [];
  return [`model/${module}.cfg does not have the facts of the code. It must be:\n${expected}`];
}

export async function checkStoreModels(input: StoreCheckInput): Promise<readonly string[]> {
  const problems: string[] = [];
  const facts = readFacts(input.source);
  console.log("Microsoft Store install, facts of the code:");
  for (const module of ["StoreAsk", "StoreInstall"] as const) {
    problems.push(...configDrift(input.modelDir, facts[module], module));
    for (const fact of FACTS[module]) {
      const value = facts[module][fact.name];
      console.log(`  ${module}.${fact.name} = ${value}: ${fact.says}`);
      if (value === true) continue;
      problems.push(
        `${module}.${fact.name} (REGRESSION): the code no longer shows that ${fact.says}. Correct the code, or correct scripts/store-facts.ts if the code only moved.`,
      );
    }
  }
  console.log("");

  const { traceRule } = input;
  const runs = STORE_RUNS.filter(
    (run) =>
      traceRule === undefined ||
      [...run.invariants, ...run.properties].some((rule) => rule === traceRule),
  );
  const correct = (module: StoreModule): Constants =>
    Object.fromEntries(FACTS[module].map((fact) => [fact.name, true]));
  const results = await runAll(input, runs, (run) => ({
    ...WORLD[run.module],
    ...(run.fromCode ? facts[run.module] : correct(run.module)),
    ...run.change,
  }));

  for (const result of results) {
    const { run, outcome, rule } = result;
    const asExpected =
      outcome === run.expect &&
      (outcome === "holds" || [...run.invariants, ...run.properties].includes(rule ?? ""));
    const words = outcome === "breaks" ? `breaks ${rule}` : outcome;
    const note = asExpected ? "" : ` (UNEXPECTED: expected ${run.expect})`;
    console.log(`${run.name}: ${words}${note}, ${result.states} states. ${run.about}`);
    if (!asExpected)
      problems.push(`${run.name} ${words}, but must be: ${run.expect}. ${run.about}`);
    if (outcome === "error") console.log(result.output.split("\n").slice(-20).join("\n"));
    if (outcome === "breaks" && (!asExpected || traceRule !== undefined)) {
      printTrace(result, traceRule !== undefined);
    }
  }
  const broken = results.filter((result) => result.run.expect === "breaks").length;
  console.log(
    `\n${results.length} runs of the Store models: ${results.length - broken} must hold, ${broken} must break.\n`,
  );
  return problems;
}
