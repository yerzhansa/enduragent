import { describe, expect, it } from "vitest";
import { sum } from "../../../src/plan-scorecard/quality/amounts.js";
import { scorePlan } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { plansForNamedAthletes } from "../athletes/todays-plans.js";
import { KNOWN_BREAKS } from "../plans/known-breaks.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { QUALITY_DISPUTES } from "../plans/quality-disputes.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { html } from "./html.js";
import { tagsIn, thingsThatLoad, unescapedTexts } from "./page-scan.js";
import { planPage } from "./plan-page.js";
import { judgedChecks } from "./results-html.js";
import { planResultsOf } from "./rule-view.js";
import { shownPlans, type ShownPlan } from "./shown-plans.js";

const fixedPlans = shownPlans();
const fixedPage = planPage(fixedPlans);

const HOSTILE = `"><script src="https://planted.invalid/x.js"></script>'<img src=x onerror=run()>&lt;`;
const HARMLESS = "planted text";

const shown = (written: WrittenPlan, name = "One plan"): ShownPlan => ({
  name,
  origin: "Written for a test.",
  written,
});

const withText = (text: string, { plan, athlete }: WrittenPlan): WrittenPlan => ({
  athlete,
  plan: {
    title: text,
    weeks: plan.weeks.map((week) => ({
      ...week,
      claimedPhase: text,
      sessions: week.sessions.map((session) => ({
        ...session,
        id: `${session.id}${text}`,
        name: text,
        claimedPurpose: text,
      })),
    })),
  },
});

const pageFullOf = (text: string) =>
  planPage([
    ...[PLAN_A, PLAN_B].map((written) => ({
      ...shown(withText(text, written), text),
      origin: text,
    })),
    { name: text, origin: text, written: { whyNoPlan: text } },
  ]);

const countOf = (part: string, page: string) => page.split(part).length - 1;

describe("the page of the fixed athletes", () => {
  it("has one section for each named athlete and for Plans A and B, with one bar per week", () => {
    expect(fixedPlans).toHaveLength(NAMED_ATHLETES.length + 2);
    expect(countOf('<section class="card" id="plan-', fixedPage)).toBe(fixedPlans.length);
    const weeks = fixedPlans.map(({ written }) =>
      "plan" in written ? written.plan.weeks.length : 0,
    );
    expect(countOf('<li class="week">', fixedPage)).toBe(sum(weeks));
  });

  it.each(plansForNamedAthletes())("shows the plan of the %s under that name", (name, written) => {
    const shownUnderName = fixedPlans.find(
      (plan) => plan.name.toLowerCase() === name.toLowerCase(),
    );
    expect(shownUnderName?.written).toEqual(written);
  });

  it("loads nothing, and tells the browser to refuse every request", () => {
    expect(thingsThatLoad(fixedPage)).toEqual([]);
    expect(fixedPage).toContain("default-src 'none'; style-src 'unsafe-inline'");
  });

  it("has no unescaped value", () => {
    expect(unescapedTexts(fixedPage)).toEqual([]);
  });
});

describe("the scan of the page", () => {
  it.each([
    '<script src="x.js"></script>',
    "<script>run()</script>",
    '<link rel="stylesheet" href="x.css">',
    '<img alt="" src="data:image/png;base64,AA">',
    '<a href="https://planted.invalid">x</a>',
    "<a href='//planted.invalid'>x</a>",
    "<svg><use href=x.svg></use></svg>",
    '<p onclick="run()">x</p>',
    '<p style="background:url(x.png)">x</p>',
    '<meta http-equiv="refresh" content="0;url=https://planted.invalid">',
    "<style>@import 'x.css';</style>",
    "<style>p { background: url(//planted.invalid/x.png); }</style>",
    "<style>@font-face { src: url('x.woff2'); }</style>",
  ])("finds %s planted in the page", (planted) => {
    expect(thingsThatLoad(fixedPage.replace("</main>", `${planted}</main>`))).not.toEqual([]);
  });

  it("does not take the address of a source for something that loads", () => {
    expect(fixedPage).toContain("https://pubmed.ncbi.nlm.nih.gov/");
  });

  it.each(["<b", "a < b", "R&D", 'say "hard"', "the athlete's"])(
    "finds the unescaped text %s planted in the page",
    (planted) => {
      expect(unescapedTexts(fixedPage.replace("</main>", `<p>${planted}</p></main>`))).toHaveLength(
        1,
      );
    },
  );
});

describe("text from outside", () => {
  it("cannot add a tag or an attribute, wherever it stands", () => {
    const page = pageFullOf(HOSTILE);
    expect(tagsIn(page)).toEqual(tagsIn(pageFullOf(HARMLESS)));
    expect(unescapedTexts(page)).toEqual([]);
    expect(thingsThatLoad(page)).toEqual([]);
    expect(page).toContain("&quot;&gt;&lt;script src=&quot;https://planted.invalid/x.js&quot;");
  });

  it("is escaped by the template, also inside an attribute, and only once", () => {
    const inner = html`<b title="${HOSTILE}">${"a & b"}</b>`;
    expect(html`<p>${inner}${[inner]}${null}${3}</p>`.markup).toBe(
      `<p>${inner.markup}${inner.markup}3</p>`,
    );
    expect(inner.markup).toContain(">a &amp; b<");
    expect(unescapedTexts(inner.markup)).toEqual([]);
    expect(tagsIn(inner.markup)).toHaveLength(2);
  });
});

describe("what a reader sees", () => {
  const pageOf = (written: WrittenPlan) => planPage([shown(written)]).split('id="plan-1"')[1];

  it("marks each disputed failure of Plan A as disputed, with its reason", () => {
    const page = pageOf(PLAN_A);
    const disputes = [...QUALITY_DISPUTES, ...KNOWN_BREAKS].filter(({ plan }) => plan === "Plan A");
    expect(countOf('class="result disputed"', page)).toBe(disputes.length);
    expect(countOf("≠ Disputed, breaks the rule:", page)).toBe(disputes.length);
    expect(countOf("Why it is disputed:", page)).toBe(disputes.length);
  });

  it("says that no check fails only when none does", () => {
    const { plan, athlete } = PLAN_C;
    const results = planResultsOf(scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS));
    const nothingFails = { ...results, failed: [], disputed: [] };
    const allDisputed = { ...nothingFails, disputed: results.failed };
    expect(judgedChecks(nothingFails).markup).toContain("No check fails");
    expect(judgedChecks(results).markup).not.toContain("No check fails");
    expect(judgedChecks(allDisputed).markup).toContain("Failed checks, all of them disputed");
    expect(judgedChecks(allDisputed).markup).not.toContain("No check fails");
  });

  it("names the missing input of a check that is not measurable", () => {
    expect(pageOf(PLAN_B)).toMatch(
      /\? Not measurable\.<\/span> Missing: the athlete&#39;s long-term training load today<\/h4>\s*<ul>\s*<li>[^<]*<code>fitness-below-ceiling</u,
    );
  });

  it("shows the reason when an athlete gets no plan", () => {
    const page = planPage([
      { name: "Nobody", origin: "", written: { whyNoPlan: "No day to ride is open." } },
    ]);
    expect(page).toContain("This athlete gets no plan. The planner says: No day to ride is open.");
    expect(countOf("<td>no plan</td>", page)).toBe(2);
  });
});
