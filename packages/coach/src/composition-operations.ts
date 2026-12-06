import type {
  CoachOperations,
  CoachTimelineOperations,
  PlanChangeRpcOperations,
  PlanCreationOperations,
  PlanningReadOperations,
  PlanningRequestOperations,
} from "@enduragent/coach-contract";
import type { PlanCalendarOperations } from "./plan-calendar-operations.js";

export type LocalCoachOperations = CoachOperations &
  PlanningReadOperations &
  PlanningRequestOperations &
  PlanCreationOperations &
  PlanChangeRpcOperations &
  PlanCalendarOperations &
  Partial<CoachTimelineOperations>;
