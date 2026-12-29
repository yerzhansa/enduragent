import { weekList } from "../../../src/plan-scorecard/quality/amounts.js";
import { html, type Html } from "./html.js";
import type { FailedRule, PlanResults, Problem, RulesWithText, RuleView } from "./rule-view.js";
import { capitalized } from "./texts.js";

const MOST_OPEN_PLACES = 5;

interface Look {
  readonly look: "fails" | "disputed";
  readonly sign: string;
  readonly rule: string;
}

const FAILS: Look = { look: "fails", sign: "✕", rule: "Breaks the rule" };
const DISPUTED: Look = { look: "disputed", sign: "≠", rule: "Disputed, breaks the rule" };

const tag = (text: string) => html` <span class="tag">${text}</span>`;

const nameOf = ({ id, isPromise, isSafety }: RuleView) =>
  html`<code>${id}</code
    >${isPromise ? tag("promise of the app") : null}${isSafety ? tag("safety") : null}`;

const shortRule = (rule: RuleView) => html`${rule.short} ${nameOf(rule)}`;
const quotedRule = (rule: RuleView) => html`“${rule.short}” ${nameOf(rule)}`;

const listOf = (rules: readonly RuleView[]) =>
  html`<ul>
    ${rules.map((rule) => html`<li>${shortRule(rule)}</li>`)}
  </ul>`;

function headingOf({ title, rules }: Problem, { sign, rule }: Look): Html {
  if (title === null)
    return html`<h4><span class="word">${sign} ${rule}:</span> ${quotedRule(rules[0])}</h4>`;
  return html`<h4><span class="word">${sign}</span> ${title}</h4>
    <ul>
      ${rules.map((each) => html`<li><span class="word">${rule}:</span> ${quotedRule(each)}</li>`)}
    </ul>`;
}

function placesOf({ places, weeks }: Problem): Html {
  const lines = places.map(
    ({ where, messages }) => html`<li><strong>${where}</strong>: ${messages.join(" Also, ")}</li>`,
  );
  if (places.length <= MOST_OPEN_PLACES)
    return html`<ul>
      ${lines}
    </ul>`;
  return html`<details>
    <summary><strong>${capitalized(weekList(weeks))}</strong>: show what is wrong in each</summary>
    <ul>
      ${lines}
    </ul>
  </details>`;
}

function ruleInFull({ id, full, sources }: FailedRule): Html {
  return html`<li>
    <code>${id}</code>: ${full} Where the limit comes from: ${sources.join("; ")}.
  </li>`;
}

const problemBlock = (look: Look) => (problem: Problem) =>
  html`<div class="result ${look.look}">
    ${headingOf(problem, look)} ${placesOf(problem)}
    ${problem.disputes.map(
      (reason) => html`<p class="reason"><strong>Why it is disputed:</strong> ${reason}</p>`,
    )}
    <details>
      <summary>
        The rule in full<span class="unseen"
          >: ${problem.rules.map(({ id }) => id).join(" and ")}</span
        >
      </summary>
      <ul>
        ${problem.rules.map(ruleInFull)}
      </ul>
    </details>
  </div>`;

const unmeasuredBlock = ({ text, rules }: RulesWithText) =>
  html`<div class="result unmeasured">
    <h4><span class="word">? Not measurable.</span> Missing: ${text}</h4>
    ${listOf(rules)}
  </div>`;

function titled(title: string, blocks: readonly Html[]): Html | null {
  return blocks.length === 0
    ? null
    : html`<div>
        <h3>${title}</h3>
        ${blocks}
      </div>`;
}

export function judgedChecks({ failed, disputed, passed, notApplicable }: PlanResults): Html {
  return html`<div class="judged">
    ${failed.length + disputed.length === 0 ? html`<h3>No check fails</h3>` : null}
    ${titled("Failed checks", failed.map(problemBlock(FAILS)))}
    ${titled(
      failed.length === 0 ? "Failed checks, all of them disputed" : "Disputed failures",
      disputed.map(problemBlock(DISPUTED)),
    )}
    <details>
      <summary>Checks that this plan passes</summary>
      <ul class="quiet">
        ${passed.map((rule) => html`<li>✓ ${shortRule(rule)}</li>`)}
      </ul>
    </details>
    <details>
      <summary>Checks that do not apply to this plan</summary>
      <ul class="quiet">
        ${notApplicable.map(
          ({ text, rules }) =>
            html`<li>${text} ${rules.map(({ id }) => html`<code>${id}</code> `)}</li>`,
        )}
      </ul>
    </details>
  </div>`;
}

export const unmeasuredChecks = ({ notMeasurable }: PlanResults): Html =>
  html`<div class="open">
    ${titled("Not measurable, so neither passed nor failed", notMeasurable.map(unmeasuredBlock))}
  </div>`;
