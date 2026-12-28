export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type Effort = "easy" | "hard";

export type StepTarget =
  | { readonly kind: "steady"; readonly percent: number }
  | { readonly kind: "range"; readonly low: number; readonly high: number }
  | { readonly kind: "ramp"; readonly from: number; readonly to: number }
  | { readonly kind: "all-out" };

export interface PlanStep {
  readonly minutes: number;
  readonly target: StepTarget;
}

export type SessionRole = "training" | "fitness-test" | "group-ride" | "event";

export interface PlanSession {
  readonly id: string;
  readonly name: string;
  readonly role: SessionRole;
  readonly date: string | null;
  readonly minutes: number;
  readonly steps: readonly PlanStep[] | null;
  readonly statedEffort: Effort | null;
  readonly claimedPurpose: string | null;
}

export interface PlanWeek {
  readonly number: number;
  readonly start: string;
  readonly end: string;
  readonly sessions: readonly PlanSession[];
  readonly claimedPhase: string | null;
  readonly claimedEasier: boolean | null;
}

export interface ScorecardPlan {
  readonly title: string;
  readonly weeks: readonly PlanWeek[];
}
