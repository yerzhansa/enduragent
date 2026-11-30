import type { PlanChangeHost } from "../../src/plan-change-operations.js";

export const NO_PLAN_CHANGES: Pick<PlanChangeHost, "plan_change.apply" | "repropose"> = {
  "plan_change.apply": () => Promise.reject(new TypeError("Plan Changes are not used here")),
  repropose: () => Promise.reject(new TypeError("Plan Changes are not used here")),
};
