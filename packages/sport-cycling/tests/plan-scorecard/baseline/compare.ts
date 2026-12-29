import { NOT_COMPARED, SIGNS, type BaselineRow, type ResultRow, type WeeksRow } from "./results.js";

const MOST_NAMES = 3;

const WORDS: Readonly<Record<string, string>> = {
  [SIGNS.fail]: "fails",
  [SIGNS["not-measurable"]]: "not measurable",
  [SIGNS["not-applicable"]]: "not applicable",
  [SIGNS.pass]: "passes",
  [SIGNS["no-plan"]]: "no plan",
};

const WORSE_WHEN_MORE: readonly string[] = [
  SIGNS.fail,
  SIGNS["not-measurable"],
  SIGNS["not-applicable"],
  SIGNS["no-plan"],
];

export type NamesIn = (set: string, rule: string) => readonly string[];

export interface Comparison {
  readonly worse: readonly string[];
  readonly other: readonly string[];
}

const NOTHING: Comparison = { worse: [], other: [] };

export const isWeeksRow = (row: BaselineRow): row is WeeksRow => "copies" in row;
export const countOf = (signs: string, sign: string): number => signs.split(sign).length - 1;

export const weeksIn = (signs: string): number =>
  [...signs].reduce(
    (sum, sign) => sum + (sign === NOT_COMPARED ? 0 : Number.parseInt(sign, 36)),
    0,
  );

export const shareText = (part: number, whole: number): string =>
  whole === 0 ? "none" : `${((100 * part) / whole).toFixed(1)}%`;

const keyOf = ({ rule, set }: BaselineRow) => `${rule}, ${set}`;
const signsIn = (row: BaselineRow) => (isWeeksRow(row) ? row.copies + row.compared : row.signs);
const sizeOf = (row: BaselineRow) => (isWeeksRow(row) ? row.copies : row.signs).length;

const changesIn = (
  names: readonly string[],
  was: string,
  is: string,
  shows: (before: string, after: string) => boolean,
  text: (sign: string) => string,
): string[] =>
  [...is].flatMap((sign, index) =>
    sign !== was[index] && shows(was[index], sign)
      ? [`${names[index]} (${text(was[index])} -> ${text(sign)})`]
      : [],
  );

const examplesOf = (changes: readonly string[]) =>
  `${changes.length} changed that way, for example ${changes.slice(0, MOST_NAMES).join(", ")}`;

const wordFor = (sign: string) => WORDS[sign] ?? sign;

function resultChanges(was: ResultRow, is: ResultRow, names: readonly string[]): Comparison {
  const key = keyOf(is);
  const line = (sign: string) => {
    const [before, after] = [was, is].map(({ signs }) => countOf(signs, sign));
    const changes = changesIn(names, was.signs, is.signs, (_before, now) => now === sign, wordFor);
    return `${key}: ${wordFor(sign)} ${before} -> ${after} of ${sizeOf(is)}. ${examplesOf(changes)}`;
  };
  const worse = WORSE_WHEN_MORE.filter(
    (sign) => countOf(is.signs, sign) > countOf(was.signs, sign),
  );
  const other = Object.values(SIGNS).filter(
    (sign) =>
      !worse.includes(sign) &&
      [...is.signs].some((now, index) => now === sign && was.signs[index] !== sign),
  );
  return { worse: worse.map(line), other: other.map(line) };
}

function weekChanges(was: WeeksRow, is: WeeksRow, names: readonly string[]): Comparison {
  const [before, after] = [was, is].map(({ copies, compared }) => ({
    copies: weeksIn(copies),
    compared: weeksIn(compared),
  }));
  const isWorse =
    after.copies * before.compared > before.copies * after.compared ||
    (after.compared === 0 && before.compared > 0);
  const texts = [before, after].map(
    ({ copies, compared }) => `${copies} of ${compared} weeks (${shareText(copies, compared)})`,
  );
  const changes = changesIn(
    names,
    was.copies,
    is.copies,
    (old, now) => weeksIn(now) > weeksIn(old) === isWorse,
    (sign) => (sign === NOT_COMPARED ? "not compared" : `${weeksIn(sign)} weeks`),
  );
  const line = `${keyOf(is)}: ${texts.join(" -> ")}. ${
    changes.length === 0 ? "Other weeks are compared now" : examplesOf(changes)
  }`;
  return isWorse ? { worse: [line], other: [] } : { worse: [], other: [line] };
}

export function compare(
  today: readonly BaselineRow[],
  baseline: readonly BaselineRow[],
  namesIn: NamesIn,
): Comparison {
  const now = new Map(today.map((row) => [keyOf(row), row]));
  const before = new Set(baseline.map(keyOf));
  const found = baseline.map((was): Comparison => {
    const is = now.get(keyOf(was));
    if (is === undefined)
      return { worse: [`${keyOf(was)}: in the baseline, but no rule measures it now`], other: [] };
    if (sizeOf(is) !== sizeOf(was))
      return {
        worse: [
          `${keyOf(was)}: ${sizeOf(was)} -> ${sizeOf(is)} athletes, so nothing can be compared. Rewrite the baseline for the new athletes first, with the planner unchanged`,
        ],
        other: [],
      };
    if (signsIn(is) === signsIn(was)) return NOTHING;
    const names = namesIn(was.set, was.rule);
    if (isWeeksRow(was) && isWeeksRow(is)) return weekChanges(was, is, names);
    if (isWeeksRow(was) || isWeeksRow(is))
      return { worse: [`${keyOf(was)}: another kind of number`], other: [] };
    return resultChanges(was, is, names);
  });
  const missing = today
    .filter((row) => !before.has(keyOf(row)))
    .map((row) => `${keyOf(row)}: not in the baseline yet`);
  return {
    worse: [...found.flatMap(({ worse }) => worse), ...missing],
    other: found.flatMap(({ other }) => other),
  };
}
