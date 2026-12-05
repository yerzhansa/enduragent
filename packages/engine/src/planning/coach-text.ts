export type CoachTextMatch =
  | { readonly kind: "no-workout" }
  | { readonly kind: "workout"; readonly planWorkoutId: string };

export type CoachTextFrom = "summary" | "file" | "laps";

export type CoachTextData = "waiting-for-file" | CoachTextFrom;

export type CoachTextBasis =
  | { readonly kind: "waiting-for-match" }
  | { readonly kind: "decided"; readonly match: CoachTextMatch; readonly data: CoachTextData };

export type CoachTextFailure = "model" | "interrupted";

export type CoachText =
  | { readonly kind: "not-written" }
  | { readonly kind: "writing"; readonly startedFor: CoachTextMatch }
  | {
      readonly kind: "kept";
      readonly writtenFor: CoachTextMatch;
      readonly writtenFrom: CoachTextFrom;
    }
  | {
      readonly kind: "failed";
      readonly startedFor: CoachTextMatch;
      readonly failedBy: CoachTextFailure;
    };

export type CoachTextPage = "open" | "closed";

export type CoachTextEvent =
  | { readonly type: "athlete-opens"; readonly basis: CoachTextBasis }
  | {
      readonly type: "match-decided";
      readonly basis: CoachTextBasis;
      readonly page: CoachTextPage;
    }
  | { readonly type: "athlete-asks-again"; readonly basis: CoachTextBasis }
  | { readonly type: "ride-synced"; readonly basis: CoachTextBasis }
  | { readonly type: "writing-finished"; readonly from: CoachTextFrom }
  | { readonly type: "writing-failed" }
  | { readonly type: "writing-abandoned" };

export type CoachTextEffect =
  | { readonly kind: "none" }
  | { readonly kind: "write"; readonly for: CoachTextMatch };

export interface CoachTextStep {
  readonly text: CoachText;
  readonly effect: CoachTextEffect;
}

export type CoachTextMarker =
  | { readonly kind: "current" }
  | { readonly kind: "written-for-another-match"; readonly writtenFor: CoachTextMatch }
  | { readonly kind: "written-before-laps" }
  | { readonly kind: "written-before-file" };

export const COACH_TEXT_NOT_WRITTEN: CoachText = Object.freeze({ kind: "not-written" });

const NONE: CoachTextEffect = Object.freeze({ kind: "none" });
const CURRENT: CoachTextMarker = Object.freeze({ kind: "current" });
const BEFORE_LAPS: CoachTextMarker = Object.freeze({ kind: "written-before-laps" });
const BEFORE_FILE: CoachTextMarker = Object.freeze({ kind: "written-before-file" });

export function sameCoachTextMatch(left: CoachTextMatch, right: CoachTextMatch): boolean {
  if (left.kind === "no-workout" || right.kind === "no-workout") return left.kind === right.kind;
  return left.planWorkoutId === right.planWorkoutId;
}

function stay(text: CoachText): CoachTextStep {
  return { text, effect: NONE };
}

function writable(basis: CoachTextBasis): CoachTextMatch | null {
  return basis.kind === "decided" && basis.data !== "waiting-for-file" ? basis.match : null;
}

function startWriting(match: CoachTextMatch): CoachTextStep {
  return { text: { kind: "writing", startedFor: match }, effect: { kind: "write", for: match } };
}

export function coachTextStep(text: CoachText, event: CoachTextEvent): CoachTextStep {
  switch (event.type) {
    case "athlete-opens": {
      const match = writable(event.basis);
      if (match === null) return stay(text);
      if (
        text.kind === "not-written" ||
        (text.kind === "failed" && text.failedBy === "interrupted")
      ) {
        return startWriting(match);
      }
      return stay(text);
    }
    case "match-decided": {
      const match = writable(event.basis);
      if (match === null || event.page !== "open") return stay(text);
      return text.kind === "not-written" ? startWriting(match) : stay(text);
    }
    case "ride-synced": {
      const match = writable(event.basis);
      return match !== null && text.kind === "not-written" ? startWriting(match) : stay(text);
    }
    case "athlete-asks-again": {
      const match = writable(event.basis);
      if (match === null) return stay(text);
      return text.kind === "kept" || text.kind === "failed" ? startWriting(match) : stay(text);
    }
    case "writing-finished":
      return text.kind === "writing"
        ? stay({ kind: "kept", writtenFor: text.startedFor, writtenFrom: event.from })
        : stay(text);
    case "writing-failed":
    case "writing-abandoned":
      return text.kind === "writing"
        ? stay({
            kind: "failed",
            startedFor: text.startedFor,
            failedBy: event.type === "writing-failed" ? "model" : "interrupted",
          })
        : stay(text);
  }
}

export function coachTextMarker(text: CoachText, basis: CoachTextBasis): CoachTextMarker {
  if (text.kind !== "kept") return CURRENT;
  if (basis.kind !== "decided" || !sameCoachTextMatch(basis.match, text.writtenFor)) {
    return { kind: "written-for-another-match", writtenFor: text.writtenFor };
  }
  if (text.writtenFrom === "summary" && (basis.data === "file" || basis.data === "laps")) {
    return BEFORE_FILE;
  }
  return basis.data === "laps" && text.writtenFrom === "file" ? BEFORE_LAPS : CURRENT;
}
