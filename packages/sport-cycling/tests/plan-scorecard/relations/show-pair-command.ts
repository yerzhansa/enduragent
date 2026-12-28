import { HOW_TO_NAME_A_PAIR, shownPair } from "./show-pair.js";

const shown = shownPair(process.argv.slice(2).join(" "));
console.log((shown ?? HOW_TO_NAME_A_PAIR).join("\n"));
if (shown === null) process.exitCode = 1;
