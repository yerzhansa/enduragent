import { scorePlan, type ScoredCheck } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { KNOWN_BREAKS } from "../plans/known-breaks.js";
import { QUALITY_DISPUTES } from "../plans/quality-disputes.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { athleteText } from "./athlete-text.js";
import { COPIED_WEEKS_CHECK } from "./copied-weeks.js";
import { html, type Html } from "./html.js";
import { judgedChecks, unmeasuredChecks } from "./results-html.js";
import { planResultsOf } from "./rule-view.js";
import type { ShownPlan } from "./shown-plans.js";
import { weekViewsOf, type WeekView } from "./week-view.js";
import { weekBars, weekTable } from "./weeks-html.js";

const DISPUTES = [...QUALITY_DISPUTES, ...KNOWN_BREAKS];
const NO_PLAN = "no plan";

export interface PlanSection {
  readonly id: string;
  readonly name: string;
  readonly copiedWeeks: string;
  readonly brokenPromises: string;
  readonly content: Html;
}

function copiedWeeksText({ outcome }: ScoredCheck, weeks: readonly WeekView[]): string {
  if (outcome.result === "not-measurable") return `not measurable, missing: ${outcome.missing}`;
  if (outcome.result === "not-applicable") return "does not apply";
  const copied = weeks.filter((week) => week.copied !== null).length;
  const loading = weeks.filter(({ kind }) => kind === "loading").length;
  const missing = weeks.flatMap(({ missingForCopyCheck }) => missingForCopyCheck ?? []);
  const unchecked =
    missing.length === 0
      ? ""
      : `, and ${missing.length} not checked, missing: ${[...new Set(missing)].join(", ")}`;
  return `${copied} of ${loading}${unchecked}`;
}

function brokenPromisesText(scores: readonly ScoredCheck[]): string {
  const broken = scores
    .filter(({ check, outcome }) => check.tier === "promise" && outcome.result === "fail")
    .map(({ check, disputed }) => `${check.id}${disputed === null ? "" : " (disputed)"}`);
  return broken.length === 0 ? "none" : broken.join(", ");
}

const card = (id: string, name: string, content: Html) =>
  html`<section class="card" id="${id}" aria-labelledby="${id}-name">
    <h2 id="${id}-name">${name}</h2>
    ${content}
  </section>`;

function scoredSection({ name, origin }: ShownPlan, id: string, written: WrittenPlan): PlanSection {
  const { plan, athlete } = written;
  const scores = scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS, DISPUTES);
  const copiedWeeksScore = scores.find(({ check }) => check.id === COPIED_WEEKS_CHECK);
  if (copiedWeeksScore === undefined) throw new Error(`No check is called ${COPIED_WEEKS_CHECK}.`);
  const weeks = weekViewsOf(written, copiedWeeksScore.outcome);
  const results = planResultsOf(scores);
  const copiedWeeks = copiedWeeksText(copiedWeeksScore, weeks);
  const content = html`<p class="quiet">${origin} ${athleteText(written)}</p>
    <p class="headline">
      Loading weeks that copy or repeat an earlier one: <strong>${copiedWeeks}</strong>
    </p>
    ${weekBars(weeks)}
    <div class="columns">
      ${weekTable(weeks)} ${judgedChecks(results)} ${unmeasuredChecks(results)}
    </div>`;
  return {
    id,
    name,
    copiedWeeks,
    brokenPromises: brokenPromisesText(scores),
    content: card(id, name, content),
  };
}

export function planSection(shown: ShownPlan, index: number): PlanSection {
  const { name, written } = shown;
  const id = `plan-${index + 1}`;
  if ("plan" in written) return scoredSection(shown, id, written);
  const content = html`<p>This athlete gets no plan. The planner says: ${written.whyNoPlan}</p>`;
  return {
    id,
    name,
    copiedWeeks: NO_PLAN,
    brokenPromises: NO_PLAN,
    content: card(id, name, content),
  };
}
