import {
  formatCivilDate,
  PLAN_CREATION_TYPED_FTP_WATTS,
  type PlanCreationAnswer,
  type PlanCreationFtpChoice,
  type PlanCreationOpenQuestion,
} from "@enduragent/coach-contract";
import type { FtpTestPlacement } from "@enduragent/sport-cycling";

export type FtpFacts =
  | { readonly kind: "has-ftp"; readonly watts: number }
  | { readonly kind: "not-connected" }
  | { readonly kind: "no-ride-settings" }
  | { readonly kind: "no-ftp"; readonly estimateWatts: number | null };

export interface FtpFactsSource {
  read(): Promise<FtpFacts>;
}

type FtpQuestion = Extract<PlanCreationOpenQuestion, { kind: "ftp-question" }>;
type Restriction = Extract<PlanCreationAnswer, { kind: "restriction" }>["restriction"];
type FtpRow = PlanCreationFtpChoice["kind"];

const ESTIMATE_NOTE =
  "intervals.icu has no FTP for you, only an estimate. Every target is a % of FTP, so this number sets every workout.";
const NO_ESTIMATE_NOTE =
  "intervals.icu has no FTP and no estimate from your rides yet. Every target is a % of FTP.";
const NO_RIDE_NOTE =
  "intervals.icu has no cycling settings yet, so the app can’t save an FTP there. Add Ride in your intervals.icu sport settings, then sync.";
const NOT_CONNECTED_NOTE =
  "intervals.icu isn’t connected, so the app can’t see an FTP or an estimate. If intervals.icu has an FTP when you connect, the app uses it. Every target is a % of FTP.";

function offeredRows(facts: FtpFacts): readonly FtpRow[] {
  switch (facts.kind) {
    case "no-ftp":
      return facts.estimateWatts === null
        ? ["test-first", "by-feel", "typed"]
        : ["eftp", "test-first", "typed"];
    case "no-ride-settings":
      return ["test-first", "by-feel"];
    case "not-connected":
      return ["test-first", "by-feel", "typed"];
    case "has-ftp":
      return ["intervals-ftp", "test-first"];
  }
}

function factsNote(facts: FtpFacts): string {
  switch (facts.kind) {
    case "no-ftp":
      return facts.estimateWatts === null ? NO_ESTIMATE_NOTE : ESTIMATE_NOTE;
    case "no-ride-settings":
      return NO_RIDE_NOTE;
    case "not-connected":
      return NOT_CONNECTED_NOTE;
    case "has-ftp":
      return `intervals.icu now has an FTP: ${facts.watts} W, so the Plan uses it. Every target is a % of FTP.`;
  }
}

function rows(facts: FtpFacts, placement: FtpTestPlacement): readonly FtpRow[] {
  return offeredRows(facts).filter((row) => row !== "test-first" || placement.kind === "placed");
}

function shortDate(date: string): string {
  return formatCivilDate(date, { weekday: "short", day: "numeric", month: "short" });
}

function noTestLine(placement: FtpTestPlacement, restriction: Restriction): string | null {
  if (placement.kind === "placed") return null;
  if (placement.reason === "race-window")
    return "No test: the only days that could hold it are in the last 7 days before your Event.";
  if (placement.reason === "no-time" || restriction.kind !== "no-hard-training")
    return "No test: no training day in your Plan has 60 minutes for it.";
  const words =
    restriction.endDate === undefined
      ? "No hard training for now"
      : `No hard training until ${formatCivilDate(restriction.endDate)}`;
  return `No test: your restriction “${words}” covers the whole Plan.`;
}

export function ftpQuestion(input: {
  readonly step: FtpQuestion["step"];
  readonly facts: FtpFacts;
  readonly placement: FtpTestPlacement;
  readonly restriction: Restriction;
}): FtpQuestion {
  const { facts, placement } = input;
  const offered = rows(facts, placement);
  const estimateWatts = facts.kind === "no-ftp" ? facts.estimateWatts : null;
  const options = offered.flatMap((row): FtpQuestion["options"] => {
    if (row === "eftp" && estimateWatts !== null)
      return [
        {
          choice: "eftp",
          watts: estimateWatts,
          label: `Use ${estimateWatts} W as my FTP`,
          detail:
            "intervals.icu’s estimate from your rides (eFTP). Set as your FTP in intervals.icu when you approve your first two weeks.",
        },
      ];
    if (row === "intervals-ftp" && facts.kind === "has-ftp")
      return [
        {
          choice: "intervals-ftp",
          label: `Use ${facts.watts} W from intervals.icu`,
          detail: "Your FTP in intervals.icu. The app doesn’t change it.",
        },
      ];
    if (row === "test-first" && placement.kind === "placed")
      return [
        {
          choice: "test-first",
          label: "Plan a 20-minute test first",
          detail: `Your Plan starts with the test on ${shortDate(placement.date)}. ${
            facts.kind === "has-ftp"
              ? `Targets use ${facts.watts} W until you confirm the FTP it proposes.`
              : "Targets are by feel until it sets your FTP."
          }`,
        },
      ];
    if (row === "by-feel")
      return [
        {
          choice: "by-feel",
          label: "Build without an FTP for now (targets by feel)",
          detail:
            "Workouts go to intervals.icu without watts. Set an FTP later and they get targets.",
        },
      ];
    return [];
  });
  return {
    kind: "ftp-question",
    step: input.step,
    prompt: "Set your FTP before the Plan is built",
    options,
    ...(offered.includes("typed")
      ? {
          typedOption: {
            label: "Type my FTP",
            detail: `Whole watts, from ${PLAN_CREATION_TYPED_FTP_WATTS.min} to ${PLAN_CREATION_TYPED_FTP_WATTS.max}.`,
            estimateWatts,
          },
        }
      : {}),
    note: [noTestLine(placement, input.restriction), factsNote(facts)]
      .filter((line) => line !== null)
      .join(" "),
  };
}

export function validFtpChoice(
  choice: PlanCreationFtpChoice,
  facts: FtpFacts,
  placement: FtpTestPlacement,
): boolean {
  if (!rows(facts, placement).includes(choice.kind)) return false;
  return (
    choice.kind !== "eftp" || (facts.kind === "no-ftp" && facts.estimateWatts === choice.watts)
  );
}

export function resolveFtpAnswer(
  choice: PlanCreationFtpChoice,
  facts: FtpFacts,
  testDate: string | null,
): { readonly choice: PlanCreationFtpChoice; readonly detail: string } | null {
  if (choice.kind === "test-first")
    return testDate === null ? null : { choice, detail: `Test first, on ${shortDate(testDate)}` };
  if (facts.kind === "has-ftp")
    return { choice: { kind: "intervals-ftp" }, detail: `${facts.watts} W from intervals.icu` };
  switch (choice.kind) {
    case "intervals-ftp":
      return null;
    case "eftp":
    case "typed":
      return { choice, detail: `${choice.watts} W, set in intervals.icu when you approve` };
    case "by-feel":
      return { choice, detail: "None for now, targets by feel" };
  }
}
