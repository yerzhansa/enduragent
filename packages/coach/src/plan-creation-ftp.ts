import type { PlanCreationFtpChoice, PlanCreationFtpFacts } from "@enduragent/coach-contract";

export type FtpFacts =
  | { readonly kind: "has-ftp"; readonly watts: number }
  | { readonly kind: "not-connected" }
  | { readonly kind: "no-ride-settings" }
  | { readonly kind: "no-ftp"; readonly estimateWatts: number | null };

export interface FtpFactsSource {
  read(): Promise<FtpFacts>;
}

export function planCreationFtpFacts(facts: FtpFacts | undefined): PlanCreationFtpFacts {
  switch (facts?.kind) {
    case undefined:
    case "not-connected":
      return { kind: "none", reason: "not-connected" };
    case "no-ride-settings":
      return { kind: "none", reason: "no-ride-settings" };
    case "has-ftp":
      return { kind: "intervals", watts: facts.watts };
    case "no-ftp":
      return facts.estimateWatts === null
        ? { kind: "none", reason: "no-estimate" }
        : { kind: "estimate", watts: facts.estimateWatts };
  }
}

export function effectiveFtpChoice(
  override: PlanCreationFtpChoice | undefined,
  facts: PlanCreationFtpFacts,
): PlanCreationFtpChoice {
  if (override !== undefined && validFtpOverride(override, facts)) return override;
  switch (facts.kind) {
    case "intervals":
      return { kind: "intervals-ftp" };
    case "estimate":
      return { kind: "eftp", watts: facts.watts };
    case "none":
      return { kind: "by-feel" };
  }
}

export function validFtpOverride(
  choice: PlanCreationFtpChoice,
  facts: PlanCreationFtpFacts,
): boolean {
  switch (choice.kind) {
    case "intervals-ftp":
      return facts.kind === "intervals";
    case "eftp":
      return facts.kind === "estimate" && facts.watts === choice.watts;
    case "test-first":
    case "typed":
    case "by-feel":
      return true;
  }
}

export const intervalsFtpWatts = (facts: PlanCreationFtpFacts): number | null =>
  facts.kind === "intervals" ? facts.watts : null;
