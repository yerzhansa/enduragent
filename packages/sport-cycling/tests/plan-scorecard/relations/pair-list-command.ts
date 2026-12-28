import { differences } from "../athletes/merge-list.js";
import {
  listedPairFailures,
  mergePairs,
  NO_FINDING,
  pairLines,
  writePairList,
} from "./pair-list.js";

const lines = pairLines(mergePairs());
const changes = differences(lines, listedPairFailures());
const unexplained = lines.filter((line) => line.endsWith(NO_FINDING));
console.log(changes.length === 0 ? "The list is up to date." : changes.join("\n"));
if (unexplained.length > 0) {
  console.log(`Nothing was written: ${unexplained.length} failures belong to no known finding.`);
  process.exitCode = 1;
} else if (changes.length > 0) {
  writePairList(lines);
  console.log(`Wrote ${lines.length} failures. Explain every change above in the pull request.`);
}
