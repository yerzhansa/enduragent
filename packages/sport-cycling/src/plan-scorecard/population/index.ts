import type { PopulationRule } from "./population-rule.js";
import { plansFollowGoalAndRiding, plansFollowTheAthlete } from "./variety.js";

export const POPULATION_RULES: readonly PopulationRule[] = [
  plansFollowTheAthlete,
  plansFollowGoalAndRiding,
];
