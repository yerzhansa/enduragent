import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { html } from "./html.js";

const { intensity, structure } = PROVISIONAL_THRESHOLDS;
const EASY_UP_TO = intensity.enduranceUpTo.value;
const MODERATE_UP_TO = intensity.thresholdUpTo.value;

const TERMS: readonly (readonly [string, string])[] = [
  ["FTP", "The highest power that the athlete can hold for about one hour."],
  [
    "Load",
    "One number for how much a ride asks of the body. One hour at FTP is 100. More time or more power gives more load.",
  ],
  [
    "Easy, moderate, hard",
    `Easy is up to ${EASY_UP_TO}% of FTP. Moderate is above that and up to ${MODERATE_UP_TO}%. Hard is above ${MODERATE_UP_TO}% or all out. In the text of a check, "hard" means moderate and hard together.`,
  ],
  [
    "Key session",
    `A planned ride with at least ${intensity.hardSessionMinutes.value} minutes above ${EASY_UP_TO}% of FTP. The week list shows its intervals and their mean power. A fitness test and the athlete's own group ride are not key sessions, but the list names them when they are hard.`,
  ],
  [
    "Kinds of key session",
    `Tempo is up to ${structure.tempoSessionUpTo.value}% of FTP, sweet spot up to ${structure.sweetSpotSessionUpTo.value}%, threshold up to ${MODERATE_UP_TO}%, VO2max up to ${intensity.vo2maxUpTo.value}%, anaerobic above that. Over-unders switch between just below and just above ${structure.overUnderCrosses.value}%.`,
  ],
  [
    "Easier week, taper, loading week",
    `An easier week has at least ${structure.lightWeekBelowLoading.value}% fewer minutes than the loading week before it, whatever the reason: planned rest, days off or limits. The taper is the lighter time right before an event. All other weeks with rides are loading weeks.`,
  ],
  ["Block", "Loading weeks in a row, with no easier week between them."],
  ["Phase", "A longer part of the plan with one aim, such as threshold or VO2max."],
  [
    "Promise of the app",
    "A rule that the app guarantees to keep, such as the weekly hours. All other checks are about good training: they measure, and block nothing.",
  ],
  ["Safety", "A rule that protects the athlete from too much riding or too little rest."],
  [
    "Provisional",
    "Every limit on this page is a first estimate. None has been compared with plans that coaches wrote.",
  ],
];

const RESULTS: readonly (readonly [string, string, string])[] = [
  [
    "fails",
    "✕ Broken rule",
    "The plan does not keep the rule. The text says in which week, what was measured and what the rule expects.",
  ],
  [
    "disputed",
    "≠ Disputed rule",
    "A plan that was written as a good example does not keep the rule. The plan and the rule both stay as they are, and the text gives the reason.",
  ],
  [
    "unmeasured",
    "? Not measurable",
    "The check lacks an input, and the text names it. This is not a pass.",
  ],
];

const LEGEND = html`<ul class="legend" aria-label="What the bars and marks mean">
  <li><span class="swatch easy"></span>easy</li>
  <li><span class="swatch moderate"></span>moderate</li>
  <li><span class="swatch hard"></span>hard</li>
  <li>
    <span class="swatch estimated"></span>estimated: a ride without steps, such as a group ride
  </li>
  <li><span class="mark copy">copy of week 1</span>the same week again, in the same block</li>
  <li>
    <span class="mark repeat">repeats week 1</span>the same key sessions again, in a later block
  </li>
  <li>
    <span class="mark event">event ≈ 69</span>the event and its estimated load, which is not in the
    bar
  </li>
</ul>`;

export const HOW_TO_READ = html`<section class="card" aria-labelledby="how-to-read">
  <h2 id="how-to-read">How to read this page</h2>
  <p class="lead">
    Each bar is one week. Its height is the load of the week, and the number above it says how much.
    Compare heights only inside one plan, because the heaviest week of each plan has the full
    height. The load of a ride is divided over easy, moderate and hard by the minutes in each.
  </p>
  ${LEGEND}
  <p class="lead">
    A mark names the earliest week that is copied. The list of weeks names all of them. Growth below
    ${PROVISIONAL_THRESHOLDS.quality.stepUpFrom.value}% and other small changes still count as a
    copy. In a week that repeats another one, the easy rides may differ.
  </p>
  <dl class="terms">
    ${TERMS.map(
      ([term, meaning]) =>
        html`<div>
          <dt>${term}</dt>
          <dd>${meaning}</dd>
        </div> `,
    )}
  </dl>
  <h3>Results of a check</h3>
  ${RESULTS.map(
    ([look, word, meaning]) =>
      html`<div class="result ${look}">
        <p><span class="word">${word}.</span> ${meaning}</p>
      </div> `,
  )}
</section> `;
