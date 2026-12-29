import { runOn } from "./athlete-run.js";
import { mergeSet, rewrittenList } from "./merge-list.js";

const athletes = mergeSet();
const { isRefused, report } = rewrittenList(runOn([...athletes.keys()]), athletes);
console.log(report.join("\n"));
if (isRefused) process.exitCode = 1;
