import { HOW_TO_READ } from "./how-to-read.js";
import { html, type Html } from "./html.js";
import { planSection, type PlanSection } from "./plan-section.js";
import type { ShownPlan } from "./shown-plans.js";
import { STYLE } from "./style.js";

const BASELINE = "packages/sport-cycling/tests/plan-scorecard/baseline/baseline.txt";

function overview(sections: readonly PlanSection[]): Html {
  const rows = sections.map(
    ({ id, name, copiedWeeks, brokenPromises }) =>
      html`<tr>
        <th scope="row"><a href="#${id}">${name}</a></th>
        <td>${copiedWeeks}</td>
        <td>${brokenPromises}</td>
      </tr> `,
  );
  return html`<section class="card" aria-label="The plans on this page">
    <table>
      <caption>
        The plans on this page
      </caption>
      <thead>
        <tr>
          <th scope="col">Plan</th>
          <th scope="col">Loading weeks that copy or repeat an earlier one</th>
          <th scope="col">Broken promises of the app</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </section> `;
}

export function planPage(plans: readonly ShownPlan[]): string {
  const sections = plans.map(planSection);
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta
          http-equiv="Content-Security-Policy"
          content="default-src 'none'; style-src 'unsafe-inline'"
        />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Training plans and their failed checks</title>
        ${STYLE}
      </head>
      <body>
        <main>
          <h1>Training plans and their failed checks</h1>
          <p class="lead">
            The plan scorecard reads a finished training plan and checks it against rules. This page
            shows plans for a few made-up athletes, and two plans that were written by hand. They
            are examples and do not show how often a rule is broken. The file
            <code>${BASELINE}</code> counts that for the checks about good training and the planner
            of the app.
          </p>
          ${overview(sections)} ${HOW_TO_READ} ${sections.map(({ content }) => content)}
        </main>
      </body>
    </html> `.markup;
}
