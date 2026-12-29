import { todaysPlanner } from "../relations/pair-run.js";
import { rewrittenBaseline, storedTexts } from "./baseline-file.js";
import { comparedPeople, namesIn, rowsOf } from "./sets.js";

const people = comparedPeople();
const report = rewrittenBaseline(rowsOf(todaysPlanner), storedTexts(), (set, rule) =>
  namesIn(set, rule, people),
);
console.log(report.join("\n"));
