import { EVENT_FAULTS } from "./event-faults.js";
import type { Fault } from "./fault.js";
import { SESSION_FAULTS } from "./session-faults.js";
import { UNSEEN_FAULTS } from "./unseen-faults.js";
import { WEEK_FAULTS } from "./week-faults.js";

export const FAULTS: readonly Fault[] = [
  ...WEEK_FAULTS,
  ...SESSION_FAULTS,
  ...EVENT_FAULTS,
  ...UNSEEN_FAULTS,
];
