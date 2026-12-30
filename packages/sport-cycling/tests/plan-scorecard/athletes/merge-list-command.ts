import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { runOn } from "./athlete-run.js";
import { mergeSet, rewrittenList } from "./merge-list.js";

const athletes = mergeSet();
const { isRefused, report } = rewrittenList(runOn([...athletes.keys()], PROMISE_CHECKS), athletes);
console.log(report.join("\n"));
if (isRefused) process.exitCode = 1;
