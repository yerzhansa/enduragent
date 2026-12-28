import { thresholdGroup } from "./threshold.js";

export const PROMISE_THRESHOLDS = thresholdGroup({
  mostRidesPerWeek: {
    value: 5,
    unit: "sessions",
    source: {
      kind: "app-promise",
      statedIn: "packages/sport-cycling/tests/creation-draft-body.test.ts",
    },
    status: "provisional",
  },
  daysBetweenHardSessions: {
    value: 2,
    unit: "days",
    source: {
      kind: "app-promise",
      statedIn: "packages/sport-cycling/tests/creation-draft-body.test.ts",
    },
    status: "provisional",
  },
  longestEventPlan: {
    value: 24,
    unit: "weeks",
    source: {
      kind: "app-promise",
      statedIn: "packages/sport-cycling/tests/creation-draft-builder.test.ts",
    },
    status: "provisional",
  },
});
