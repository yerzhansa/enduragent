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
    `A planned ride with at least ${intensity.hardSessionMinutes.value} minutes above ${EASY_UP_TO}% of FTP. The week list shows its intervals and their mean power. A fitness test and the athlete's own group ride are not key sessions, but the list also names each fitness test, each hard group ride and each planned ride whose effort is unknown.`,
  ],
  [
    "Kinds of key session",
    `Tempo is up to ${structure.tempoSessionUpTo.value}% of FTP, sweet spot up to ${structure.sweetSpotSessionUpTo.value}%, threshold up to ${MODERATE_UP_TO}%, VO2max up to ${intensity.vo2maxUpTo.value}%, anaerobic above that. Over-unders switch between just below and just above ${structure.overUnderCrosses.value}%.`,
  ],
  [
    "Easier week, taper, loading week",
    `An easier week has at least ${structure.lightWeekBelowLoading.value}% fewer minutes than the loading week before it, whatever the reason: planned rest, days off or limits. More than ${structure.mostLightWeeksInARow.value} such weeks in a row are a new, lower load instead, and a week among them is easier only when it is that far below the new load. The taper is the lighter time right before an event. All other weeks with rides are loading weeks.`,
  ],
  ["Block", "Loading weeks in a row, with no other week between them."],
  ["Phase", "A longer part of the plan with one aim, such as threshold or VO2max."],
  [
    "Promise of the app",
    "A rule that the app guarantees to keep, such as the weekly hours. All other checks are about good training: they measure, and block nothing.",
  ],
  ["Safety", "A rule that protects the athlete from too much riding or too little rest."],
  [
    "Limit",
    "The number that a rule allows. Every limit of the checks about good training is a first estimate, and none has been compared with plans that coaches wrote.",
  ],
];

const RESULTS: readonly (readonly [string, string, string])[] = [
  [
    "fails",
    "✕ Breaks the rule",
    "The plan does not keep the rule. The text says in which week, what was measured and what the rule expects.",
  ],
  [
    "disputed",
    "≠ Disputed, breaks the rule",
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
    <span class="mark unchecked">not checked</span>may be a copy or a repeat, but a planned ride in
    this week or in an earlier one may be hard and has no steps, so the check cannot tell
  </li>
  <li>
    <span class="mark event">event ≈ 69</span>the event and its estimated load, which is not in the
    bar. The planner of the app writes at most 60 minutes for an event, however long it really
    takes, so this load can be far too low
  </li>
</ul>`;

export const HOW_TO_READ = html`<section class="card" aria-labelledby="how-to-read">
  <h2 id="how-to-read">How to read this page</h2>
  <p class="lead">
    Each bar is one week. Its height is the load of the week, and the number above it says how much.
    Compare heights only inside one plan, because the heaviest week of each plan has the full
    height. The load of a ride is divided over easy, moderate and hard by what the minutes cost: a
    minute at twice the power costs four times as much.
  </p>
  ${LEGEND}
  <p class="lead">
    The mark “copy of” names the earliest week of the same block that is the same. The mark
    “repeats” names the earliest week of an earlier block that had all of its key sessions. A week
    that does both has the mark “copy of”, and the list of weeks names all of them. Growth below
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
