import type { PlanChangeIntent } from "@enduragent/coach-contract";

export const titles = {
  "weekday-duration": "Limit weekday duration",
  "weekday-unavailable": "Keep a weekday free",
  "hard-weekday": "No hard training on a weekday",
  "weekly-duration": "Limit weekly duration",
  "longest-workout": "Limit the longest Workout",
  inverse: "Undo the latest Change",
  ftp: "Correct FTP",
  "choose-workout": "Choose a Workout for today",
} satisfies Record<Exclude<PlanChangeIntent["kind"], "supporting-event">, string>;

export const eventTitles = {
  add: "Add a Supporting Event",
  remove: "Remove a Supporting Event",
  role: "Change a Supporting Event role",
  manual: "Correct a Supporting Event",
  "source-update": "Accept synchronized event details",
  name: "Rename a Supporting Event",
} satisfies Record<Extract<PlanChangeIntent, { kind: "supporting-event" }>["operation"], string>;
