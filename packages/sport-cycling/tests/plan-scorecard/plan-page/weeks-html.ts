import { weekList } from "../../../src/plan-scorecard/quality/amounts.js";
import { html, type Html } from "./html.js";
import { BANDS } from "./load-bands.js";
import { capitalized } from "./texts.js";
import type { WeekView } from "./week-view.js";

const KIND_MARKS = {
  loading: null,
  recovery: "easier",
  taper: "taper",
  empty: "no rides",
} as const;

const KIND_TEXTS = {
  loading: "Loading week",
  recovery: "Easier week",
  taper: "Taper",
  empty: "No rides",
} as const;

const bandsIn = ({ loadPerBand }: WeekView) => BANDS.filter((band) => loadPerBand[band] > 0);

const loadText = (week: WeekView) =>
  `${week.loadPerBand.estimated > 0 ? "≈ " : ""}${Math.round(week.load)}`;

function spokenLoad(week: WeekView): string {
  const bands = bandsIn(week).map((band) => `${band} ${Math.round(week.loadPerBand[band])}`);
  return `Load ${loadText(week)}${bands.length === 0 ? "" : `: ${bands.join(", ")}`}.`;
}

const percent = (part: number, all: number) => (all === 0 ? 0 : (100 * part) / all).toFixed(2);

function barOf(week: WeekView, heaviest: number): Html {
  const bands = bandsIn(week)
    .reverse()
    .map((band) => {
      const height = percent(week.loadPerBand[band], week.load);
      return html`<div class="band ${band}" style="height:${height}%"></div>`;
    });
  return html`<div class="bar" style="height:${percent(week.load, heaviest)}%">${bands}</div>`;
}

function markOf({ copied, missingForCopyCheck, kind }: WeekView): Html | null {
  if (copied !== null && copied.copies.length > 0)
    return html`<span class="mark copy">copy of week ${Math.min(...copied.copies)}</span>`;
  if (copied !== null)
    return html`<span class="mark repeat">repeats week ${Math.min(...copied.repeats)}</span>`;
  if (missingForCopyCheck !== null) return html`<span class="mark unchecked">not checked</span>`;
  const word = KIND_MARKS[kind];
  return word === null ? null : html`<span class="mark kind">${word}</span>`;
}

function weekColumn(week: WeekView, heaviest: number): Html {
  const events = week.events.map(
    ({ load }) => html`<span class="mark event">event ≈&nbsp;${Math.round(load)}</span>`,
  );
  return html`<li class="week">
    <div class="plot">
      <span aria-hidden="true">${loadText(week)}</span>
      ${barOf(week, heaviest)}
    </div>
    <span class="number"><span class="unseen">Week </span>${week.number}</span>
    <span class="unseen">${spokenLoad(week)}</span>
    ${markOf(week)}${events}
  </li>`;
}

export function weekBars(weeks: readonly WeekView[]): Html {
  const heaviest = Math.max(0, ...weeks.map(({ load }) => load));
  return html`<ol class="weeks">
    ${weeks.map((week) => weekColumn(week, heaviest))}
  </ol>`;
}

function kindOfWeek({ kind, copied, missingForCopyCheck, events }: WeekView): Html {
  const copies = [
    ...(copied === null || copied.copies.length === 0 ? [] : [`copies ${weekList(copied.copies)}`]),
    ...(copied === null || copied.repeats.length === 0
      ? []
      : [`repeats the key sessions of ${weekList(copied.repeats)}`]),
  ].join(" and ");
  const kindText =
    copies === "" ? html`${KIND_TEXTS[kind]}` : html`<strong>${capitalized(copies)}</strong>`;
  const unchecked =
    missingForCopyCheck === null
      ? null
      : html`; <strong>not checked for copies</strong>, missing: ${missingForCopyCheck}`;
  return html`${kindText}${unchecked}${events.map(({ name }) => html`; event: ${name}`)}`;
}

function weekLine(week: WeekView): Html {
  const { number, keySessions } = week;
  return html`<tr>
    <th scope="row">${number}</th>
    <td>${keySessions.length === 0 ? "None" : capitalized(keySessions.join("; "))}</td>
    <td>${kindOfWeek(week)}</td>
  </tr>`;
}

export function weekTable(weeks: readonly WeekView[]): Html {
  return html`<table class="week-list">
    <caption>
      Key sessions, week by week
    </caption>
    <thead>
      <tr>
        <th scope="col">Week</th>
        <th scope="col">Key sessions</th>
        <th scope="col">What kind of week</th>
      </tr>
    </thead>
    <tbody>
      ${weeks.map(weekLine)}
    </tbody>
  </table>`;
}
