import type { LifeHappenedTap, PlanChangeIntent } from "@enduragent/coach-contract";

export const titles = {
  "weekday-duration": "Limit weekday duration",
  "weekday-unavailable": "Keep a weekday free",
  "hard-weekday": "No hard training on a weekday",
  "weekly-duration": "Limit weekly duration",
  "longest-workout": "Limit the longest Workout",
  "easy-ride": "Make one ride easy",
  inverse: "Undo the latest Change",
  ftp: "Correct FTP",
  "choose-workout": "Choose a Workout for today",
  "no-hard-training": "Keep it easy until I feel better",
  "end-no-hard-training": "Hard workouts come back",
} satisfies Record<Exclude<PlanChangeIntent["kind"], "supporting-event">, string>;

export const eventTitles = {
  add: "Add a Supporting Event",
  remove: "Remove a Supporting Event",
  role: "Change a Supporting Event role",
  manual: "Correct a Supporting Event",
  "source-update": "Accept synchronized event details",
  name: "Rename a Supporting Event",
} satisfies Record<Extract<PlanChangeIntent, { kind: "supporting-event" }>["operation"], string>;

export const lifeHappenedTitles = {
  "only-45-min": "Only 45 min today",
  "cant-ride": "Can't ride today",
  "tired-or-sick": "Tired or sick",
  undo: "Undo Life happened",
} satisfies Record<LifeHappenedTap, string>;
