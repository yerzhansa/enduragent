import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { planPage } from "./plan-page.js";
import { shownPlans } from "./shown-plans.js";

const FILE = fileURLToPath(new URL("../../../../../.tests/plan-page/plans.html", import.meta.url));

mkdirSync(dirname(FILE), { recursive: true });
writeFileSync(FILE, planPage(shownPlans()));
console.log(`Wrote ${FILE}`);
