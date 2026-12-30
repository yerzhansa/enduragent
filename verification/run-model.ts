// The shared runner of the TLA+ models in verification/models/. The scripts/check.ts of a
// model passes its facts and options to runModel(), and TLC then checks the model against
// the live code.
//
//   node verification/models/<skill>/scripts/check.ts
//   node verification/models/<skill>/scripts/check.ts --model <name>
//   node verification/models/<skill>/scripts/check.ts --trace <Rule>
//   node verification/models/<skill>/scripts/check.ts --confirm
//
// Exit 0: every rule does what the facts of the code predict, every fixed variant holds,
//         every witness and broken variant fails, and the fingerprints match.
// Exit 1: a regression, an unexpected break or hold, a witness or broken variant that does
//         not fail, a .cfg that disagrees with the code, a TLC error, or a wrong argument.
// Exit 2: Java or TLC is missing.
// Exit 3: covered code changed since the sync commit in references/coverage.json.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArguments, type Arguments } from "./run-model/arguments.ts";
import {
  coverageKey,
  createSource,
  firstLine,
  readCodeFacts,
  type CodeFacts,
} from "./run-model/code-facts.ts";
import type {
  BreakCause,
  FlagChanges,
  FlagMap,
  ModelOptions,
  ModelSpec,
  RuleFact,
} from "./run-model/options.ts";
import { Stop } from "./run-model/stop.ts";
import { findJava, findTlc, parseTrace, startTlc, type TraceStep } from "./run-model/tlc.ts";

// ---------------------------------------------------------------- one model

interface Run {
  readonly options: ModelOptions;
  readonly args: Arguments;
  readonly skillRoot: string;
  readonly java: string;
  readonly jar: string;
  readonly problems: string[];
}

interface TlcResult {
  readonly violated: string | undefined;
  readonly trace: readonly TraceStep[];
  readonly distinct: string;
}

const tlaBoolean = (value: boolean | undefined): string => (value ? "TRUE" : "FALSE");

const withFlags = (flags: FlagMap, ...changes: readonly FlagChanges[]): FlagMap =>
  Object.assign({}, flags, ...changes);

const causesOf = (rule: RuleFact, flags: FlagMap): BreakCause[] =>
  rule.breaksWhen.filter((cause) => cause.when(flags));

const fixesOf = (rule: RuleFact): FlagChanges[] => rule.breaksWhen.map((cause) => cause.fixedWith);

function runTlc(
  { options, skillRoot, java, jar }: Run,
  model: ModelSpec,
  flags: FlagMap,
  invariants: readonly string[],
  workers: number | "auto" = options.workers ?? 2,
): TlcResult {
  const output = startTlc({
    java,
    jar,
    modelFolder: join(skillRoot, "model", model.dir),
    module: model.module,
    config: [
      "CONSTANTS",
      ...model.flags.map((flag) => `  ${flag.name} = ${tlaBoolean(flags[flag.name])}`),
      "SPECIFICATION Spec",
      `INVARIANTS ${invariants.join(" ")}`,
      ...(options.reportDeadlocks ? [] : ["CHECK_DEADLOCK FALSE"]),
      "",
    ].join("\n"),
    workers,
    label: `${basename(skillRoot)}-${model.name}`,
  });
  const violated = /Invariant (\w+) is violated/.exec(output)?.[1];
  const clean = output.includes("Model checking completed. No error has been found.");
  if (
    (violated === undefined && !clean) ||
    /Warning: The variable \w+ was changed while it is specified as UNCHANGED/.test(output)
  ) {
    console.error(output);
    throw new Error(
      `TLC did not finish cleanly on ${model.name} (${invariants.join(", ")}); the model needs fixing.`,
    );
  }
  return {
    violated,
    trace: violated === undefined ? [] : parseTrace(output, options.traceDetail ?? "variables"),
    distinct: [...output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? "?",
  };
}

function printTrace({ args }: Run, model: ModelSpec, { trace }: TlcResult): void {
  trace.forEach((step, index) => {
    console.log(`    ${index + 1}. ${model.steps[step.action] ?? step.action} [${step.action}]`);
    if (args.traceRule === undefined) return;
    for (const change of step.changes) console.log(`         ${change}`);
  });
}

function checkModel(run: Run, model: ModelSpec, flags: FlagMap): void {
  const { options, args, problems } = run;
  const { traceWorkers } = options;
  const printBreak = (variant: FlagMap, violated: string, found: TlcResult): void =>
    printTrace(
      run,
      model,
      traceWorkers === undefined ? found : runTlc(run, model, variant, [violated], traceWorkers),
    );

  console.log(`=== ${model.name} (${model.module}.tla) ===`);
  for (const flag of model.flags) {
    console.log(`  ${flag.name} = ${flags[flag.name]}: ${flag.says}`);
  }
  console.log("");

  const rules = model.rules.filter(
    (rule) => args.traceRule === undefined || rule.name === args.traceRule,
  );
  const holding = rules.filter((rule) => causesOf(rule, flags).length === 0);
  const open = rules.filter((rule) => causesOf(rule, flags).length > 0);

  // 1. All rules that must hold on the code of today, with TypeOK.
  const together = runTlc(run, model, flags, ["TypeOK", ...holding.map((rule) => rule.name)]);
  if (together.violated !== undefined) {
    problems.push(
      together.violated === "TypeOK"
        ? `${model.name}: TypeOK broke (model reached an out-of-domain state).`
        : `${model.name}: ${together.violated} broke with no known cause.`,
    );
    console.log(`  ${together.violated}: BREAKS (UNEXPECTED: no known cause)`);
    printBreak(flags, together.violated, together);
    console.log("");
  }
  for (const rule of holding.filter((entry) => entry.name !== together.violated)) {
    console.log(
      `  ${rule.name}: ${together.violated === undefined ? "holds" : "not checked (stopped at break above)"}`,
    );
    console.log(`    ${rule.says}`);
  }
  if (together.violated === undefined) {
    const checked = `holding rules + TypeOK${options.reportDeadlocks ? " + NoDeadlock" : ""}`;
    console.log(`  (${checked} verified across ${together.distinct} distinct states)\n`);
  }

  // 2. Each rule with an active cause must break, and shows its counterexample.
  for (const rule of open) {
    const causes = causesOf(rule, flags);
    const alone = runTlc(run, model, flags, [rule.name], traceWorkers);
    const label = causes
      .map((cause) =>
        cause.finding === undefined
          ? `REGRESSION: ${cause.because}`
          : `finding ${cause.finding}: ${cause.because}`,
      )
      .join("; ");
    if (alone.violated === undefined) {
      console.log(`  ${rule.name}: holds (UNEXPECTED: holds although ${label})`);
      problems.push(`${model.name}: ${rule.name} held although extracted facts predict it breaks.`);
    } else {
      console.log(`  ${rule.name}: BREAKS (${label})`);
      console.log(`    ${rule.says}`);
      printTrace(run, model, alone);
    }
    for (const cause of causes.filter((entry) => entry.finding === undefined)) {
      const because = cause.because.replace(/\.$/, "");
      problems.push(`${model.name}: ${rule.name} regressed because ${because}.`);
    }
    console.log("");
  }

  // 3. With every cause of the open rules fixed, all rules must hold, with TypeOK.
  if (open.length > 0) {
    const fixedFlags = withFlags(flags, ...open.flatMap(fixesOf));
    const fixed = runTlc(run, model, fixedFlags, ["TypeOK", ...rules.map((rule) => rule.name)]);
    if (fixed.violated !== undefined) {
      problems.push(
        `${model.name}: ${fixed.violated} still breaks even with every modeled finding cause fixed.`,
      );
      console.log(`  Fixed variant: ${fixed.violated} still BREAKS:`);
      printBreak(fixedFlags, fixed.violated, fixed);
    } else {
      const checked = `finding rule(s)${options.reportDeadlocks ? " + holding rules + NoDeadlock" : ""}`;
      console.log(
        `  Fixed variant: all ${open.length} ${checked} hold (${fixed.distinct} distinct states).`,
      );
    }
    console.log("");
  }

  // 4. Every witness must fail, and every broken variant must break its rule.
  for (const rule of rules) {
    if (runTlc(run, model, flags, [rule.witness]).violated === undefined) {
      problems.push(`${model.name}: ${rule.witness} never failed, so ${rule.name} may be vacuous.`);
    }
    const base =
      options.brokenVariantsFrom === "fixed" ? withFlags(flags, ...fixesOf(rule)) : flags;
    for (const breakFlags of rule.breakWith) {
      if (runTlc(run, model, withFlags(base, breakFlags), [rule.name]).violated === undefined) {
        problems.push(
          `${model.name}: ${rule.name} did not break with ${JSON.stringify(breakFlags)}.`,
        );
      }
    }
  }
  console.log(`  Witnesses and broken variants verified for ${rules.length} rule(s).\n`);
}

// ---------------------------------------------------------------- the whole check

interface Coverage {
  readonly syncCommit: string;
  readonly fingerprints: Readonly<Record<string, string>>;
}

function configProblems(
  { driftNamesFinding = false }: ModelOptions,
  skillRoot: string,
  model: ModelSpec,
  flags: FlagMap,
): string[] {
  const configFile = posix.join("model", model.dir, `${model.module}.cfg`);
  const committed = readFileSync(join(skillRoot, configFile), "utf8");
  const drift = model.flags
    .map((flag) => flag.name)
    .filter((name) => !committed.includes(`${name} = ${tlaBoolean(flags[name])}`));
  const findingOf = new Map<string, string>();
  for (const cause of driftNamesFinding ? model.rules.flatMap((rule) => rule.breaksWhen) : []) {
    if (cause.finding === undefined) continue;
    for (const flag of Object.keys(cause.fixedWith)) findingOf.set(flag, cause.finding);
  }
  const guards = drift.filter((flag) => !findingOf.has(flag));
  return [
    ...(guards.length > 0
      ? [`${configFile} disagrees with the code on ${guards.join(", ")}.`]
      : []),
    ...drift
      .filter((flag) => findingOf.has(flag))
      .map((flag) =>
        flags[flag]
          ? `${flag} now reads true, so the code no longer has the shape of finding ${findingOf.get(flag)}. ` +
            "That can be a fix or only a rewording: reproduce the finding as SKILL.md says before you change the .cfg."
          : `${flag} now reads false, so the code has the shape of finding ${findingOf.get(flag)} again. ` +
            "Restore the fix, or reproduce the finding and set the .cfg back to FALSE.",
      ),
  ];
}

const git = (repoRoot: string, ...args: readonly string[]): string =>
  spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" }).stdout.trim();

function confirmCoverage(
  { covered, skillNamesSyncCommit }: ModelOptions,
  repoRoot: string,
  coveragePath: string,
  fingerprints: CodeFacts["fingerprints"],
): void {
  const coveredFiles = [...new Set(covered.map((entry) => entry.file))];
  const dirty = git(repoRoot, "status", "--porcelain", "--", ...coveredFiles);
  if (dirty !== "") {
    throw new Stop(1, `Commit covered product files first, then run --confirm:\n${dirty}`);
  }
  const base = git(repoRoot, "merge-base", "HEAD", "origin/main");
  const sameAsMain =
    base !== "" &&
    spawnSync("git", ["diff", "--quiet", base, "HEAD", "--", ...coveredFiles], { cwd: repoRoot })
      .status === 0;
  const syncCommit = git(repoRoot, "rev-parse", "--short=9", sameAsMain ? base : "HEAD");
  mkdirSync(dirname(coveragePath), { recursive: true });
  writeFileSync(coveragePath, `${JSON.stringify({ syncCommit, fingerprints }, null, 2)}\n`);
  console.log(
    `Recorded ${covered.length} fingerprints at ${syncCommit}${skillNamesSyncCommit ? ". Put that commit in SKILL.md." : " in references/coverage.json."}`,
  );
}

function check(options: ModelOptions, argv: readonly string[]): number {
  const { models, covered, skillNamesSyncCommit } = options;
  const args = parseArguments(argv, models);
  const skillRoot = resolve(dirname(fileURLToPath(options.script)), "..");
  const repoRoot = resolve(skillRoot, "../../..");
  const coveragePath = join(skillRoot, "references/coverage.json");
  const coverage: Coverage = existsSync(coveragePath)
    ? JSON.parse(readFileSync(coveragePath, "utf8"))
    : { syncCommit: "", fingerprints: {} };

  const facts = readCodeFacts(createSource(repoRoot, options.blockStart), options);
  const changed = covered.filter((entry) => {
    const key = coverageKey(entry);
    return coverage.fingerprints[key] !== facts.fingerprints[key];
  });
  const selected = models
    .filter((model) => args.model === undefined || model.name === args.model)
    .filter(
      (model) =>
        args.traceRule === undefined || model.rules.some((rule) => rule.name === args.traceRule),
    )
    .map((model) => ({ model, flags: facts.flags.get(model.name) ?? {} }));

  const problems: string[] = [];
  if (skillNamesSyncCommit) {
    const skill = readFileSync(join(skillRoot, "SKILL.md"), "utf8");
    if (!args.confirm && coverage.syncCommit !== "" && !skill.includes(coverage.syncCommit)) {
      problems.push(
        `SKILL.md does not name the sync commit ${coverage.syncCommit} from references/coverage.json.`,
      );
    }
  }
  for (const { model, flags } of selected) {
    problems.push(...configProblems(options, skillRoot, model, flags));
  }

  const run: Run = { options, args, skillRoot, java: findJava(), jar: findTlc(), problems };
  console.log(`Code facts at ${git(repoRoot, "rev-parse", "--short=9", "HEAD")}:\n`);
  for (const { model, flags } of selected) checkModel(run, model, flags);

  const printStale = (): void => {
    console.error(`STALE: covered code changed since sync commit ${coverage.syncCommit}:`);
    for (const entry of changed) {
      console.error(`  ${entry.file}: ${firstLine(entry.needle)}  (models ${entry.models})`);
    }
    console.error(
      `Re-read each changed function against its TLA+ model, then run with --confirm${skillNamesSyncCommit ? " and update SKILL.md" : ""}.`,
    );
  };

  for (const problem of problems) console.error(`PROBLEM: ${problem}`);
  if (problems.length > 0) {
    if (changed.length > 0 && !args.confirm) printStale();
    return 1;
  }
  if (args.confirm) {
    confirmCoverage(options, repoRoot, coveragePath, facts.fingerprints);
    return 0;
  }
  if (changed.length > 0) {
    printStale();
    return 3;
  }
  console.log(
    `OK. Models, code facts, witnesses, and broken variants agree at sync commit ${coverage.syncCommit}.`,
  );
  return 0;
}

/** Checks the models of one skill and returns the exit code. */
export function runModel(options: ModelOptions, argv: readonly string[]): number {
  try {
    return check(options, argv);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.error(error.message);
    return error.exitCode;
  }
}
