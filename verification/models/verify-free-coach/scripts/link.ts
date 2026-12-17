// Links model/FreeCoach.tla to the Free Coach code: the reducer's transition table,
// the guards that other files keep, the model's step list, and the code fingerprints.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import {
  CASES,
  COVERED,
  GUARDS,
  NOT_READ,
  OWNERS,
  expected,
  type Case,
  type Expect,
} from "./facts.ts";
import {
  INPUTS,
  MACHINE,
  describeInput,
  describeOutcome,
  describeSituation,
  type Event,
  type Mark,
  type Outcome,
  type Reducer,
} from "./reducer.ts";

export class AnchorLost extends Error {}

const EVENT: Record<Mark, Event> = { low: "free_credits_low", exhausted: "free_credits_exhausted" };
const EVENT_RULE = /marker|fires-nothing/u;

// ---------------------------------------------------------------- code text

type Found = { readonly name: string; readonly node: ts.Node };

function declared(node: ts.Node): Found | undefined {
  const named =
    ts.isFunctionDeclaration(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isPropertyAssignment(node);
  return named && node.name !== undefined ? { name: node.name.getText(), node } : undefined;
}

function find(scope: ts.Node, [name, ...rest]: readonly string[]): ts.Node | undefined {
  if (name === undefined) return scope;
  const queue = [...scope.getChildren()];
  for (const node of queue) {
    if (declared(node)?.name === name) return find(node, rest);
    queue.push(...node.getChildren());
  }
  return undefined;
}

/** The declaration's code with comments removed and spaces folded, so a fact never reads a comment. */
export function codeOf(root: string, file: string, code: string): string {
  let text: string;
  try {
    text = readFileSync(join(root, file), "utf8");
  } catch {
    throw new AnchorLost(`${file} is gone`);
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const node = find(source, code.split("."));
  if (node === undefined) throw new AnchorLost(`${file}: cannot find ${code}`);
  return ts
    .createPrinter({ removeComments: true })
    .printNode(ts.EmitHint.Unspecified, node, source)
    .replace(/\s+/gu, " ");
}

export const coverageKey = (file: string, code: string): string => `${file} :: ${code}`;

export function fingerprints(root: string): Record<string, string> {
  return Object.fromEntries(
    COVERED.map(([file, code]) => [
      coverageKey(file, code),
      createHash("sha256")
        .update(codeOf(root, file, code))
        .digest("hex")
        .slice(0, 12),
    ]),
  );
}

// ---------------------------------------------------------------- the reducer's table

export interface TableResult {
  readonly cells: number;
  readonly compared: number;
  readonly leftOut: number;
  /** How many cells each reason leaves out. */
  readonly reasons: ReadonlyMap<string, number>;
  readonly mismatches: readonly string[];
  /** Rules that a mismatching cell carries. */
  readonly broken: ReadonlySet<string>;
  /** Every model step the table expects, as from|action|to. */
  readonly steps: ReadonlySet<string>;
  /** For each expected answer, the model steps that can give it; one of them must exist. */
  readonly choices: readonly (readonly string[])[];
  readonly rules: ReadonlySet<string>;
}

function wanted(c: Case, e: Exclude<Expect, { kind: "left-out" }>, start: Outcome): Outcome {
  const marks = c.marks ?? [];
  if (e.kind === "none") return { ...start, fired: [], accepted: !(e.refused ?? false) };
  const reset = e.reset === true;
  const fire = e.fire;
  const kept: Mark[] = reset ? [] : [...marks];
  const fires = fire !== undefined && !kept.includes(fire);
  const after = fires ? [...kept, fire] : kept;
  const order: Mark[] = ["low", "exhausted"];
  return {
    fc: e.to,
    before: e.before,
    fired: fires ? [EVENT[fire]] : [],
    marks: order.filter((mark) => after.includes(mark)),
    accepted: e.refused === undefined ? true : !e.refused,
  };
}

const same = (a: Outcome, b: Outcome, accepted: boolean): boolean =>
  a.fc === b.fc &&
  a.before === b.before &&
  (!accepted || a.accepted === b.accepted) &&
  a.fired.join() === b.fired.join() &&
  a.marks.join() === b.marks.join();

export function runTable(reducer: Reducer): TableResult {
  const mismatches: string[] = [];
  const broken = new Set<string>();
  const steps = new Set<string>();
  const choices = new Map<string, readonly string[]>();
  const rules = new Set<string>();
  let cells = 0;
  let compared = 0;
  let leftOut = 0;
  const reasons = new Map<string, number>();
  for (const c of CASES) {
    const read = reducer.start(c);
    const start: Outcome = { ...read, fired: [], accepted: true };
    if (
      c.step === c.before &&
      c.only === undefined &&
      (read.fc !== c.fc || read.before !== c.before)
    )
      mismatches.push(
        `${MACHINE}: reads ${describeSituation(c)} as ${read.fc}, the model as ${c.fc}`,
      );
    for (const input of INPUTS) {
      cells += 1;
      const e = expected(c, input);
      if (e.kind === "left-out") {
        leftOut += 1;
        reasons.set(e.why, (reasons.get(e.why) ?? 0) + 1);
        continue;
      }
      compared += 1;
      for (const rule of e.rules) rules.add(rule);
      if (e.kind === "step" && e.actions.length > 0) {
        const options = e.actions.map((action) => `${e.from}|${action}|${e.to}`);
        for (const option of options) steps.add(option);
        choices.set(options.join(" "), options);
      }
      const want = wanted(c, e, start);
      const got = reducer.step(c, input);
      if (same(want, got, e.refused !== undefined)) continue;
      // A wrong state breaks the state rules; a wrong event or marker breaks the event rules.
      const events =
        want.fired.join() !== got.fired.join() || want.marks.join() !== got.marks.join();
      const states =
        want.fc !== got.fc || want.before !== got.before || want.accepted !== got.accepted;
      for (const rule of e.rules) if (EVENT_RULE.test(rule) ? events : states) broken.add(rule);
      const model =
        e.kind === "none"
          ? "no step"
          : e.actions.length === 0
            ? "no step, main's duty"
            : e.actions.join(" or ");
      const carried = e.rules.length === 0 ? "" : ` [${e.rules.join(", ")}]`;
      mismatches.push(
        `${MACHINE}: ${describeSituation(c)} × ${describeInput(input)}: the model (${model}) gives ` +
          `${describeOutcome(want)}; the reducer gives ${describeOutcome(got)}${carried}`,
      );
    }
  }
  return {
    cells,
    compared,
    leftOut,
    reasons,
    mismatches,
    broken,
    steps,
    choices: [...choices.values()],
    rules,
  };
}

// ---------------------------------------------------------------- guards

export interface GuardResult {
  readonly failed: readonly string[];
  readonly broken: ReadonlySet<string>;
  readonly rules: ReadonlySet<string>;
}

export function runGuards(root: string): GuardResult {
  const failed: string[] = [];
  const broken = new Set<string>();
  const rules = new Set<string>();
  for (const guard of GUARDS) {
    for (const rule of guard.rules) rules.add(rule);
    const texts = guard.reads.map(([file, code]) => codeOf(root, file, code));
    if (guard.holds(...texts)) continue;
    for (const rule of guard.rules) broken.add(rule);
    const where = guard.reads.map(([file, code]) => `${file} ${code}`).join(", ");
    failed.push(`${where}: no longer true that ${guard.says} [${guard.rules.join(", ")}]`);
  }
  return { failed, broken, rules };
}

// ---------------------------------------------------------------- the model's step list

/** The actions of Next, in model/FreeCoach.tla. */
export function nextActions(tla: string): readonly string[] {
  const body = /^Next ==\n([\s\S]*?)\n\n/mu.exec(tla)?.[1];
  if (body === undefined) throw new Error("model/FreeCoach.tla has no Next");
  return [...body.matchAll(/\\\/ (\w+)/gu)].map((match) => match[1] ?? "");
}

/** The rules of AllRules, in model/FreeCoach.tla. */
export function allRules(tla: string): readonly string[] {
  const body = /^AllRules == \{([\s\S]*?)\}/mu.exec(tla)?.[1];
  if (body === undefined) throw new Error("model/FreeCoach.tla has no AllRules");
  return [...body.matchAll(/"([\w-]+)"/gu)].map((match) => match[1] ?? "");
}

/** from|action|to for every edge of TLC's state graph (-dump dot,actionlabels). */
export function modelSteps(dot: string): ReadonlySet<string> {
  const fc = new Map<string, string>();
  for (const match of dot.matchAll(/^(-?\d+) \[label="[^\n]*?\/\\\\ fc = \\"(\w+)\\"/gmu))
    fc.set(match[1] ?? "", match[2] ?? "");
  const steps = new Set<string>();
  for (const match of dot.matchAll(/^(-?\d+) -> (-?\d+) \[label="(\w+)"/gmu)) {
    const from = fc.get(match[1] ?? "");
    const to = fc.get(match[2] ?? "");
    if (from === undefined || to === undefined)
      throw new Error("the state graph has an edge to an unknown state");
    steps.add(`${from}|${match[3]}|${to}`);
  }
  return steps;
}

/** Problems with the link between the model's step list and the table. */
export function compareSteps(
  tla: string,
  graph: ReadonlySet<string>,
  table: TableResult,
  guards: GuardResult,
): readonly string[] {
  const problems: string[] = [];
  const actions = nextActions(tla);
  const owned = new Set([...table.steps].map((step) => step.split("|")[1] ?? ""));
  for (const action of actions)
    if (!owned.has(action) && OWNERS[action] === undefined)
      problems.push(
        `Next has ${action}, but facts.ts neither maps it to the reducer nor names its owner.`,
      );
  for (const action of [...owned, ...Object.keys(OWNERS)])
    if (!actions.includes(action))
      problems.push(`facts.ts names ${action}, but Next has no such action.`);
  for (const options of table.choices)
    if (!options.some((step) => graph.has(step)))
      problems.push(
        `facts.ts expects the step ${options.join(" or ").replaceAll("|", " → ")}, but TLC never takes it.`,
      );
  for (const step of graph) {
    const [from, action = "", to] = step.split("|");
    if (from !== to && OWNERS[action] === undefined && !table.steps.has(step))
      problems.push(
        `TLC takes the step ${step.replaceAll("|", " → ")}, but no reducer case in facts.ts expects it.`,
      );
  }
  const read = new Set([...table.rules, ...guards.rules, ...Object.keys(NOT_READ)]);
  for (const rule of allRules(tla))
    if (!read.has(rule)) problems.push(`No code fact reads the rule ${rule}.`);
  for (const rule of read)
    if (!allRules(tla).includes(rule))
      problems.push(`facts.ts names the rule ${rule}, which AllRules does not have.`);
  return problems;
}
