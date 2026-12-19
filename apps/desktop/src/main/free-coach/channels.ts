export const FREE_COACH_OFFERED_CHANNEL = "enduragent:free-coach:offered" as const;
export const FREE_COACH_SIGN_IN_CHANNEL = "enduragent:free-coach:sign-in" as const;
export const FREE_COACH_CANCEL_CHANNEL = "enduragent:free-coach:cancel" as const;
export const FREE_COACH_REOPEN_CHANNEL = "enduragent:free-coach:reopen" as const;
export const FREE_COACH_SIGN_OUT_CHANNEL = "enduragent:free-coach:sign-out" as const;
export const FREE_COACH_DELETE_CHANNEL = "enduragent:free-coach:delete" as const;
export const FREE_COACH_CATALOG_CHANNEL = "enduragent:free-coach:catalog" as const;

export const FREE_COACH_SIGN_IN_STATUSES: ReadonlySet<string> = new Set([
  "granted",
  "rotated",
  "noCredits",
  "noCreditsKept",
  "noCreditsUnchanged",
  "paused",
  "canceled",
  "not-finished",
  "not-switched",
  "not-saved",
  "failed",
  "rate-limited",
  "unavailable",
  "reopened",
]);
export const FREE_COACH_DELETE_STATUSES: ReadonlySet<string> = new Set([
  "erased",
  "failed",
  "canceled",
]);
export const FREE_COACH_REFUSALS: ReadonlySet<string> = new Set([
  "not-offered",
  "busy",
  "not-finished",
]);
