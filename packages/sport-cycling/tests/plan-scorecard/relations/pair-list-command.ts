import { jumpLines, LARGE_JUMPS, sweptSteps } from "./jump-list.js";
import { listedIn, rewritten } from "./list-file.js";
import {
  MEASURED_PAIRS,
  measuredLines,
  mergePairs,
  PAIR_FAILURES,
  pairLines,
} from "./pair-list.js";

const outcomes = mergePairs();
const { isRefused, report } = rewritten([
  { file: PAIR_FAILURES, today: pairLines(outcomes), listed: listedIn(PAIR_FAILURES) },
  { file: MEASURED_PAIRS, today: measuredLines(outcomes), listed: listedIn(MEASURED_PAIRS) },
  { file: LARGE_JUMPS, today: jumpLines(sweptSteps()), listed: listedIn(LARGE_JUMPS) },
]);
console.log(report.join("\n"));
if (isRefused) process.exitCode = 1;
