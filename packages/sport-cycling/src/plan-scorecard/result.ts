import type { AthleteCard } from "./athlete.js";
import type { ScorecardPlan } from "./plan.js";
import type { Thresholds } from "./thresholds/index.js";

export type EvidenceSource =
  | {
      readonly kind: "published";
      readonly author: string;
      readonly year: number;
      readonly title: string;
      readonly url: string;
      readonly supports: "value" | "method";
    }
  | { readonly kind: "app-promise"; readonly statedIn: string }
  | { readonly kind: "researcher-draft"; readonly reason: string }
  | { readonly kind: "athlete-answer"; readonly answer: string };

export type MeasureUnit =
  | "minutes"
  | "days"
  | "weeks"
  | "sessions"
  | "types"
  | "percent"
  | "load"
  | "ratio";

export interface ExpectedRange {
  readonly atLeast?: number;
  readonly atMost?: number;
  readonly below?: number;
}

export type PlanPlace =
  | { readonly week: null; readonly session?: undefined }
  | {
      readonly week: number;
      readonly session?: {
        readonly id: string;
        readonly name: string;
        readonly date: string | null;
      };
    };

export interface Violation {
  readonly place: PlanPlace;
  readonly problem: string;
  readonly measured: number;
  readonly expected: ExpectedRange;
  readonly unit: MeasureUnit;
  readonly source: EvidenceSource;
}

export type Measures = Readonly<Record<string, number>>;

export type CheckResult =
  | { readonly result: "pass"; readonly measures: Measures }
  | {
      readonly result: "fail";
      readonly measures: Measures;
      readonly violations: readonly [Violation, ...Violation[]];
    }
  | { readonly result: "not-applicable"; readonly reason: string }
  | { readonly result: "not-measurable"; readonly missing: string };

export type CheckTier = "promise" | "quality";

export interface DisputedCheck {
  readonly plan: string;
  readonly checkId: string;
  readonly reason: string;
}

export interface PlanCheck {
  readonly id: string;
  readonly tier: CheckTier;
  readonly safety: boolean;
  readonly statement: string;
  readonly run: (plan: ScorecardPlan, athlete: AthleteCard, thresholds: Thresholds) => CheckResult;
}
