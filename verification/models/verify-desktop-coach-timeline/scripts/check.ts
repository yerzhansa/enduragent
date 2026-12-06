// Model-checks the desktop Coach timeline in SQLite (ADR-0093): its writers,
// Delete history, and the memory flush watermark, against live TypeScript code.
//
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts --model <name>
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts --trace <Rule>
//   node verification/models/verify-desktop-coach-timeline/scripts/check.ts --confirm
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COVERED,
  MODELS,
  type Covered,
  type FlagMap,
  type ModelSpec,
  type RuleFact,
  type Source,
} from "./facts.ts";

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(skillRoot, "../../..");
const modelRoot = join(skillRoot, "model");
const coveragePath = join(skillRoot, "references/coverage.json");
const TLC_VERSION = "1.7.4";
const TLC_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLC_VERSION}/tla2tools.jar`;
const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

function parseArgs(argv: readonly string[]): {
  readonly model: string | undefined;
  readonly traceRule: string | undefined;
  readonly confirm: boolean;
} {
  let model: string | undefined;
  let traceRule: string | undefined;
  let confirm = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--model") {
      if (i + 1 >= argv.length) {
        console.error("--model requires a model name.");
        process.exit(1);
      }
      model = argv[++i];
    } else if (arg === "--trace") {
      if (i + 1 >= argv.length) {
        console.error("--trace requires a rule name.");
        process.exit(1);
      }
      traceRule = argv[++i];
    } else if (arg === "--confirm") {
      confirm = true;
    } else {
      console.error(`Unknown argument ${arg}. Use --model NAME, --trace RULE, or --confirm.`);
      process.exit(1);
    }
  }
  if (confirm && (model !== undefined || traceRule !== undefined)) {
    console.error("--confirm checks every model and rule; run it without --model or --trace.");
    process.exit(1);
  }
  if (model !== undefined && !MODELS.some((entry) => entry.name === model)) {
    console.error(`No model named ${model}. Models: ${MODELS.map((entry) => entry.name).join(", ")}`);
    process.exit(1);
  }
  const allRules = MODELS.flatMap((entry) => entry.rules.map((rule) => rule.name));
  if (traceRule !== undefined && !allRules.includes(traceRule)) {
    console.error(`No rule named ${traceRule}. Rules: ${allRules.join(", ")}`);
    process.exit(1);
  }
  return { model, traceRule, confirm };
}

const options = parseArgs(process.argv.slice(2));

function scanCode(text: string, from: number, visit: (ch: string) => boolean): number {
  let quote: string | undefined;
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (visit(ch)) return i;
  }
  return -1;
}

function matchClose(text: string, open: number, opener: string, closer: string): number {
  let depth = 0;
  return scanCode(text, open, (ch) => {
    if (ch === opener) depth += 1;
    else if (ch === closer) {
      depth -= 1;
      if (depth === 0) return true;
    }
    return false;
  });
}

function nthIndex(text: string, needle: string, nth: number): number {
  let at = -1;
  for (let count = 0; count < nth; count += 1) {
    at = text.indexOf(needle, at + 1);
    if (at === -1) return -1;
  }
  return at;
}

class AnchorLost extends Error {
  constructor(file: string, needle: string) {
    super(`${file}: cannot find ${JSON.stringify(needle.split("\n")[0])}`);
  }
}

const files = new Map<string, string>();
const source: Source = {
  read(file) {
    let text = files.get(file);
    if (text === undefined) {
      const path = join(repoRoot, file);
      if (!existsSync(path)) throw new AnchorLost(file, "(file)");
      text = readFileSync(path, "utf8");
      files.set(file, text);
    }
    return text;
  },
  block(file, needle, nth = 1) {
    const text = source.read(file);
    const at = nthIndex(text, needle, nth);
    if (at === -1) throw new AnchorLost(file, needle);
    let open: number;
    if (needle.endsWith("{")) {
      open = at + needle.length - 1;
    } else {
      let parens = 0;
      open = scanCode(text, at, (ch) => {
        if (ch === "(") parens += 1;
        else if (ch === ")") parens -= 1;
        return ch === "{" && parens === 0;
      });
    }
    const close = open === -1 ? -1 : matchClose(text, open, "{", "}");
    if (close === -1) throw new AnchorLost(file, needle);
    return text.slice(at, close + 1);
  },
  call(file, needle) {
    const text = source.read(file);
    const at = text.indexOf(needle);
    if (at === -1) throw new AnchorLost(file, needle);
    const parenAt = text.indexOf("(", at);
    if (parenAt === -1) throw new AnchorLost(file, needle);
    const close = matchClose(text, parenAt, "(", ")");
    if (close === -1) throw new AnchorLost(file, needle);
    return text.slice(at, close + 1);
  },
  statement(file, needle) {
    const text = source.read(file);
    const at = text.indexOf(needle);
    if (at === -1) throw new AnchorLost(file, needle);
    let depth = 0;
    const end = scanCode(text, at, (ch) => {
      if (ch === "(" || ch === "{" || ch === "[") depth += 1;
      if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
      return (ch === ";" || ch === ",") && depth <= 0;
    });
    if (end === -1) throw new AnchorLost(file, needle);
    return text.slice(at, end + 1);
  },
  code(text) {
    return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  },
};

function extract(entry: Covered): string {
  return entry.kind === "block"
    ? source.block(entry.file, entry.needle, entry.nth)
    : source[entry.kind](entry.file, entry.needle);
}

function fingerprint(text: string): string {
  return createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 12);
}

const coverageKey = (entry: Covered): string =>
  `${entry.file} :: ${entry.needle}${entry.nth === undefined ? "" : ` #${entry.nth}`}`;

function miseJavaCandidates(): string[] {
  const root = join(homedir(), ".local", "share", "mise", "installs", "java");
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root)
      .filter((entry) => !entry.startsWith("."))
      .flatMap((entry) => [
        join(root, entry, "bin", "java"),
        join(root, entry, "Contents", "Home", "bin", "java"),
      ]);
  } catch {
    return [];
  }
}

function findJava(): string | undefined {
  const candidates = [
    process.env.JAVA,
    process.env.JAVA_HOME === undefined ? undefined : join(process.env.JAVA_HOME, "bin/java"),
    "java",
    ...miseJavaCandidates(),
  ];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === "") continue;
    const probe = spawnSync(candidate, ["-version"], { encoding: "utf8" });
    if (probe.status === 0) return candidate;
  }
  return undefined;
}

function tlcJar(): string {
  const configured = process.env.TLA2TOOLS;
  const cacheRoot = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  const jar = configured ?? join(cacheRoot, "enduragent-verify", `tla2tools-${TLC_VERSION}.jar`);
  const verified = (): boolean =>
    existsSync(jar) && createHash("sha256").update(readFileSync(jar)).digest("hex") === TLC_SHA256;
  if (verified()) return jar;
  if (configured !== undefined) {
    console.error(`TLA2TOOLS points at ${jar}, which is missing or does not match TLC ${TLC_VERSION}.`);
    process.exit(2);
  }
  mkdirSync(dirname(jar), { recursive: true });
  const download = spawnSync("curl", ["-fsSL", "-o", jar, TLC_URL], { stdio: "inherit" });
  if (download.status !== 0 || !verified()) {
    rmSync(jar, { force: true });
    console.error(`Could not fetch TLC ${TLC_VERSION} from ${TLC_URL} with SHA-256 ${TLC_SHA256}.`);
    process.exit(2);
  }
  return jar;
}

interface TlcRun {
  readonly violated: string | undefined;
  readonly trace: readonly { action: string; changes: string[] }[];
  readonly distinct: string;
}

function makeConfig(model: ModelSpec, flags: FlagMap, invariants: readonly string[]): string {
  const constants = model.flags.map((flag) => `  ${flag.name} = ${flags[flag.name] ? "TRUE" : "FALSE"}`);
  return [
    "CONSTANTS",
    ...constants,
    "SPECIFICATION Spec",
    `INVARIANTS ${invariants.join(" ")}`,
    "CHECK_DEADLOCK FALSE",
    "",
  ].join("\n");
}

type TlaValue = string | readonly TlaValue[] | { readonly [key: string]: TlaValue };

function parseValue(text: string): TlaValue {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|<<|>>|\|->|[[\]{}(),]|[^\s[\]{}(),"<>|]+|\S/g) ?? [];
  let at = 0;
  const value = (): TlaValue => {
    const token = tokens[at++];
    if (token === "[") {
      const record: Record<string, TlaValue> = {};
      while (tokens[at] !== "]" && at < tokens.length) {
        const key = tokens[at++]!;
        at += 1;
        record[key] = value();
        if (tokens[at] === ",") at += 1;
      }
      at += 1;
      return record;
    }
    if (token === "<<" || token === "{") {
      const close = token === "<<" ? ">>" : "}";
      const items: TlaValue[] = [];
      while (tokens[at] !== close && at < tokens.length) {
        items.push(value());
        if (tokens[at] === ",") at += 1;
      }
      at += 1;
      if (token === "{" && items.every((item) => typeof item === "string")) return `{${items.join(", ")}}`;
      return items;
    }
    return token ?? "";
  };
  const parsed = value();
  return at === tokens.length ? parsed : text;
}

function flatten(prefix: string, value: TlaValue, into: Map<string, string>): void {
  if (typeof value === "string") {
    into.set(prefix, value);
  } else if (Array.isArray(value)) {
    if (value.every((item) => typeof item === "string")) into.set(prefix, `<<${value.join(", ")}>>`);
    else value.forEach((item, index) => flatten(`${prefix}[${index + 1}]`, item, into));
  } else {
    for (const [key, item] of Object.entries(value)) flatten(`${prefix}.${key}`, item, into);
  }
}

function parseTrace(output: string): TlcRun["trace"] {
  const steps: { action: string; changes: string[] }[] = [];
  let previous = new Map<string, string>();
  for (const chunk of output.split(/\n(?=State \d+: )/).slice(1)) {
    const header = /^State \d+: <?(\w+)/.exec(chunk);
    const raw = new Map<string, string>();
    let name: string | undefined;
    for (const line of chunk.split("\n").slice(1)) {
      const assignment = /^\/\\ (\w+) = (.*)$/.exec(line);
      if (assignment !== null) {
        name = assignment[1]!;
        raw.set(name, assignment[2]!);
      } else if (name !== undefined && line.startsWith(" ")) {
        raw.set(name, `${raw.get(name)} ${line.trim()}`);
      } else if (line.trim() === "") break;
    }
    const values = new Map<string, string>();
    for (const [variable, text] of raw) flatten(variable, parseValue(text), values);
    const changes = [...values]
      .filter(([entry, value]) => previous.get(entry) !== value)
      .map(([entry, value]) => `${entry} = ${value}`);
    steps.push({ action: header?.[1] ?? "?", changes });
    previous = values;
  }
  return steps;
}

function runTlc(
  java: string,
  jar: string,
  model: ModelSpec,
  flags: FlagMap,
  invariants: readonly string[],
  workers: "1" | "auto" = "auto",
): TlcRun {
  const work = mkdtempSync(join(tmpdir(), `desktop-coach-timeline-${model.name}-`));
  try {
    writeFileSync(
      join(work, `${model.module}.tla`),
      readFileSync(join(modelRoot, model.dir, `${model.module}.tla`)),
    );
    writeFileSync(join(work, "MC.cfg"), makeConfig(model, flags, invariants));
    const result = spawnSync(
      java,
      [
        "-XX:+UseParallelGC",
        `-Djava.io.tmpdir=${work}`,
        "-cp",
        jar,
        "tlc2.TLC",
        "-workers",
        workers,
        "-config",
        "MC.cfg",
        "-metadir",
        join(work, "states"),
        `${model.module}.tla`,
      ],
      { cwd: work, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const output = `${result.stdout}${result.stderr}`;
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
      trace: violated === undefined ? [] : parseTrace(output),
      distinct: [...output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? "?",
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function printTrace(model: ModelSpec, run: TlcRun): void {
  run.trace.forEach((step, index) => {
    const words = model.steps[step.action] ?? step.action;
    console.log(`    ${index + 1}. ${words} [${step.action}]`);
    if (options.traceRule !== undefined) {
      for (const change of step.changes) console.log(`         ${change}`);
    }
  });
}

const git = (...gitArgs: string[]): string =>
  spawnSync("git", gitArgs, { cwd: repoRoot, encoding: "utf8" }).stdout.trim();

const coverage = existsSync(coveragePath)
  ? (JSON.parse(readFileSync(coveragePath, "utf8")) as {
      syncCommit: string;
      fingerprints: Record<string, string>;
    })
  : { syncCommit: "", fingerprints: {} as Record<string, string> };

const flagsByModel = new Map<string, FlagMap>();
const currentFingerprints: Record<string, string> = {};
try {
  for (const model of MODELS) {
    const flags = Object.fromEntries(model.flags.map((flag) => [flag.name, flag.read(source)]));
    flagsByModel.set(model.name, flags);
  }
  for (const entry of COVERED) currentFingerprints[coverageKey(entry)] = fingerprint(extract(entry));
} catch (error) {
  if (!(error instanceof AnchorLost)) throw error;
  console.error(`STALE: ${error.message}. The code moved; re-read it, then update scripts/facts.ts.`);
  process.exit(3);
}

const problems: string[] = [];
const skill = readFileSync(join(skillRoot, "SKILL.md"), "utf8");
if (!options.confirm && coverage.syncCommit !== "" && !skill.includes(coverage.syncCommit)) {
  problems.push(`SKILL.md does not name the sync commit ${coverage.syncCommit} from references/coverage.json.`);
}

const selectedModels = MODELS.filter((model) => {
  if (options.model !== undefined && model.name !== options.model) return false;
  if (options.traceRule !== undefined) return model.rules.some((rule) => rule.name === options.traceRule);
  return true;
});

for (const model of selectedModels) {
  const flags = flagsByModel.get(model.name)!;
  const committedCfg = readFileSync(join(modelRoot, model.dir, `${model.module}.cfg`), "utf8");
  const cfgDrift = model.flags
    .filter((flag) => !committedCfg.includes(`${flag.name} = ${flags[flag.name] ? "TRUE" : "FALSE"}`))
    .map((flag) => flag.name);
  const findingOf = new Map(
    model.rules.flatMap((rule) =>
      rule.breaksWhen.flatMap((cause) =>
        cause.finding === undefined ? [] : Object.keys(cause.fixedWith).map((flag) => [flag, cause.finding!] as const),
      ),
    ),
  );
  const guardDrift = cfgDrift.filter((flag) => !findingOf.has(flag));
  if (guardDrift.length > 0) {
    problems.push(`model/${model.dir}/${model.module}.cfg disagrees with the code on ${guardDrift.join(", ")}.`);
  }
  for (const flag of cfgDrift.filter((entry) => findingOf.has(entry))) {
    problems.push(
      flags[flag]
        ? `${flag} now reads true, so the code no longer has the shape of finding ${findingOf.get(flag)}. ` +
            "That can be a fix or only a rewording: reproduce the finding as SKILL.md says before you change the .cfg."
        : `${flag} now reads false, so the code has the shape of finding ${findingOf.get(flag)} again. ` +
            "Restore the fix, or reproduce the finding and set the .cfg back to FALSE.",
    );
  }
}

const changed = COVERED.filter(
  (entry) => coverage.fingerprints[coverageKey(entry)] !== currentFingerprints[coverageKey(entry)],
);

const java = findJava();
if (java === undefined) {
  console.error("No Java runtime found. Install Java 11+ (for example via mise or Homebrew Temurin) or set JAVA.");
  process.exit(2);
}
const jar = tlcJar();

const headShort = git("rev-parse", "--short=9", "HEAD");
console.log(`Code facts at ${headShort}:\n`);

const causesOf = (rule: RuleFact, flags: FlagMap) =>
  rule.breaksWhen.filter((cause) => cause.when(flags));

for (const model of selectedModels) {
  const flags = flagsByModel.get(model.name)!;
  console.log(`=== ${model.name} (${model.module}.tla) ===`);
  for (const flag of model.flags) {
    console.log(`  ${flag.name} = ${flags[flag.name]}: ${flag.says}`);
  }
  console.log("");

  const rules = model.rules.filter(
    (rule) => options.traceRule === undefined || rule.name === options.traceRule,
  );
  const holding = rules.filter((rule) => causesOf(rule, flags).length === 0);
  const open = rules.filter((rule) => causesOf(rule, flags).length > 0);

  const together = runTlc(java, jar, model, flags, ["TypeOK", ...holding.map((rule) => rule.name)]);
  if (together.violated !== undefined) {
    problems.push(
      together.violated === "TypeOK"
        ? `${model.name}: TypeOK broke (model reached an out-of-domain state).`
        : `${model.name}: ${together.violated} broke with no known cause.`,
    );
    console.log(`  ${together.violated}: BREAKS (UNEXPECTED: no known cause)`);
    printTrace(model, runTlc(java, jar, model, flags, [together.violated], "1"));
    console.log("");
  }
  for (const rule of holding.filter((entry) => entry.name !== together.violated)) {
    console.log(
      `  ${rule.name}: ${together.violated === undefined ? "holds" : "not checked (stopped at break above)"}`,
    );
    console.log(`    ${rule.says}`);
  }
  if (together.violated === undefined) {
    console.log(`  (holding rules + TypeOK verified across ${together.distinct} distinct states)\n`);
  }

  for (const rule of open) {
    const causes = causesOf(rule, flags);
    const run = runTlc(java, jar, model, flags, [rule.name], "1");
    const label = causes
      .map((cause) =>
        cause.finding === undefined
          ? `REGRESSION: ${cause.because}`
          : `finding ${cause.finding}: ${cause.because}`,
      )
      .join("; ");
    if (run.violated === undefined) {
      console.log(`  ${rule.name}: holds (UNEXPECTED: holds although ${label})`);
      problems.push(`${model.name}: ${rule.name} held although extracted facts predict it breaks.`);
    } else {
      console.log(`  ${rule.name}: BREAKS (${label})`);
      console.log(`    ${rule.says}`);
      printTrace(model, run);
    }
    for (const cause of causes.filter((entry) => entry.finding === undefined)) {
      problems.push(`${model.name}: ${rule.name} regressed because ${cause.because.replace(/\.$/, "")}.`);
    }
    console.log("");
  }

  if (open.length > 0) {
    const fixedFlags: FlagMap = Object.assign(
      { ...flags },
      ...open.flatMap((rule) => rule.breaksWhen.map((cause) => cause.fixedWith)),
    );
    const fixed = runTlc(java, jar, model, fixedFlags, ["TypeOK", ...rules.map((rule) => rule.name)]);
    if (fixed.violated !== undefined) {
      problems.push(`${model.name}: ${fixed.violated} still breaks even with every modeled finding cause fixed.`);
      console.log(`  Fixed variant: ${fixed.violated} still BREAKS:`);
      printTrace(model, runTlc(java, jar, model, fixedFlags, [fixed.violated], "1"));
    } else {
      console.log(`  Fixed variant: all ${open.length} finding rule(s) hold (${fixed.distinct} distinct states).`);
    }
    console.log("");
  }

  for (const rule of rules) {
    if (runTlc(java, jar, model, flags, [rule.witness]).violated === undefined) {
      problems.push(`${model.name}: ${rule.witness} never failed, so ${rule.name} may be vacuous.`);
    }
    const ruleBase: FlagMap = Object.assign(
      { ...flags },
      ...rule.breaksWhen.map((cause) => cause.fixedWith),
    );
    for (const breakFlags of rule.breakWith) {
      const broken = runTlc(java, jar, model, { ...ruleBase, ...breakFlags }, [rule.name]);
      if (broken.violated === undefined) {
        problems.push(`${model.name}: ${rule.name} did not break with ${JSON.stringify(breakFlags)}.`);
      }
    }
  }
  console.log(`  Witnesses and broken variants verified for ${rules.length} rule(s).\n`);
}

const printStale = (): void => {
  console.error(`STALE: covered code changed since sync commit ${coverage.syncCommit}:`);
  for (const entry of changed) {
    console.error(`  ${entry.file}: ${entry.needle.split("\n")[0]}  (models ${entry.models})`);
  }
  console.error("Re-read each changed function against its TLA+ model, then run with --confirm and update SKILL.md.");
};

for (const problem of problems) console.error(`PROBLEM: ${problem}`);
if (problems.length > 0) {
  if (changed.length > 0 && !options.confirm) printStale();
  process.exit(1);
}

if (options.confirm) {
  const coveredFiles = [...new Set(COVERED.map((entry) => entry.file))];
  const dirty = git("status", "--porcelain", "--", ...coveredFiles);
  if (dirty !== "") {
    console.error(`Commit covered product files first, then run --confirm:\n${dirty}`);
    process.exit(1);
  }
  const base = git("merge-base", "HEAD", "origin/main");
  const sameAsMain =
    base !== "" &&
    spawnSync("git", ["diff", "--quiet", base, "HEAD", "--", ...coveredFiles], { cwd: repoRoot }).status === 0;
  const syncCommit = git("rev-parse", "--short=9", sameAsMain ? base : "HEAD");
  mkdirSync(dirname(coveragePath), { recursive: true });
  writeFileSync(
    coveragePath,
    `${JSON.stringify({ syncCommit, fingerprints: currentFingerprints }, null, 2)}\n`,
  );
  console.log(`Recorded ${COVERED.length} fingerprints at ${syncCommit}. Put that commit in SKILL.md.`);
  process.exit(0);
}

if (changed.length > 0) {
  printStale();
  process.exit(3);
}

console.log(`OK. Models, code facts, witnesses, and broken variants agree at sync commit ${coverage.syncCommit}.`);
