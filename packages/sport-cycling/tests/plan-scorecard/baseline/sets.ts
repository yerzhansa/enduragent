import { POPULATION_RULES } from "../../../src/plan-scorecard/population/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { mergeSet } from "../athletes/merge-list.js";
import { samplePopulation, type InputPopulation } from "../population/athlete-pairs.js";
import type { Planner } from "../relations/pair-run.js";
import {
  pairNames,
  planRows,
  populationRows,
  signsFor,
  type Athlete,
  type BaselineRow,
} from "./results.js";

export const MERGE_SET = "merge set";
export const NAMED = "named athletes";
export const EACH_PAIR = "far pairs one by one";
export const ALL_PAIRS = "far pairs together";

const POPULATION_SEED = 20261228;
const POPULATION_ATHLETES = 150;

export const mergeAthletes = (): Athlete[] =>
  [...mergeSet()].map(([input, name]) => ({ name, input }));

export const comparedPeople = (): InputPopulation =>
  samplePopulation(POPULATION_SEED, POPULATION_ATHLETES);

export const SETS: Readonly<Record<string, string>> = {
  [MERGE_SET]:
    "2,000 random athletes of seed 20261228, one example of each finding, and the saved athletes: the athletes of athletes/merge-list.ts. Their cards say neither how they rode in recent weeks nor what kind of event they have, so a rule that needs one of these measures fewer of them, or nobody.",
  [NAMED]:
    "the athletes of athletes/named-athletes.ts. The cards of some say how they rode in recent weeks and what kind of event they have.",
  [EACH_PAIR]: `pairs of very different athletes among ${POPULATION_ATHLETES} random athletes, seed ${POPULATION_SEED}, after their limits on days and dates, their group rides and the fitness test first are taken away, and with the same start and 12 weeks for everyone. For plans-follow-goal-and-riding the second athlete is a copy of the first one with the goal and the usual riding of the other. The rule judges each pair as if it were the only one, beside all almost identical pairs.`,
  [ALL_PAIRS]: "the same pairs, judged together as the rule is meant.",
};

export function namesIn(set: string, rule: string, people: InputPopulation): string[] {
  if (set === MERGE_SET) return mergeAthletes().map(({ name }) => name);
  if (set === NAMED) return NAMED_ATHLETES.map(({ name }) => name);
  const population = POPULATION_RULES.find(({ id }) => id === rule);
  if (set === EACH_PAIR && population !== undefined) return pairNames(people, population);
  return [ALL_PAIRS];
}

export function rowsOf(planner: Planner): BaselineRow[] {
  const rowsFor = (set: string, athletes: readonly Athlete[]) =>
    planRows(
      set,
      athletes.map((athlete) => signsFor(athlete, planner(athlete.input))),
    );
  return [
    ...rowsFor(MERGE_SET, mergeAthletes()),
    ...rowsFor(NAMED, NAMED_ATHLETES),
    ...populationRows(comparedPeople(), planner, { eachPair: EACH_PAIR, allPairs: ALL_PAIRS }),
  ];
}
