import { runOn, withoutFinding } from "./athlete-run.js";
import { differences, linesOf, listedFailures, mergeSet, writeList } from "./merge-list.js";

const athletes = mergeSet();
const { failures } = runOn([...athletes.keys()]);
const unexplained = linesOf(withoutFinding(failures), athletes);
const lines = linesOf(failures, athletes);
const changes = differences(lines, listedFailures());
console.log(changes.length === 0 ? "The list is up to date." : changes.join("\n"));
if (unexplained.length > 0) {
  console.log(`Nothing was written: ${unexplained.length} failures belong to no known finding.`);
  process.exitCode = 1;
} else if (changes.length > 0) {
  writeList(lines);
  console.log(`Wrote ${lines.length} failures. Explain every change above in the pull request.`);
}
