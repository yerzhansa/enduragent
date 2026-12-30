import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { loadOf } from "../../../src/plan-scorecard/intensity.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { sum } from "../../../src/plan-scorecard/quality/amounts.js";
import { trainingIn } from "../../../src/plan-scorecard/quality/key-sessions.js";
import { planFactsOf } from "../../../src/plan-scorecard/quality/plan-facts.js";
import { weeksNotCopied } from "../../../src/plan-scorecard/quality/weeks-not-copied.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { plansForNamedAthletes, plansForRandomAthletes } from "../athletes/todays-plans.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import { overviewOn, plansOn } from "./drawn-page.js";
import { loadPerBandOf } from "./load-bands.js";
import { planPage } from "./plan-page.js";
import { capitalized } from "./texts.js";
import { copyCheckThatNeverFails, missingInputPerWeek } from "./unchecked-weeks.js";
import { weekViewsOf } from "./week-view.js";
import { weekTable } from "./weeks-html.js";

const SEED = 20261229;
const RANDOM_ATHLETES = 8;
const AROUND = { warmUp: 15, coolDown: 10 };

const intervals = (count: number, percent = 110, weekday: WrittenRide["weekday"] = TUESDAY) =>
  keyRide(weekday, "Intervals", sets(count, [effort(5, at(percent))], 3), AROUND);
const withoutSteps = (ride: WrittenRide): WrittenRide => ({ ...ride, steps: null });
const loading = (count: number, long: number) => ({
  rides: [intervals(count), easyRide(THURSDAY, 80), easyRide(SUNDAY, long)],
});
const EASIER = { rides: [easyRide(THURSDAY, 60), easyRide(SUNDAY, 80)] };

const planOf = (
  weeks: readonly { readonly rides: readonly WrittenRide[] }[],
  answers: Partial<AthleteCard> = {},
): WrittenPlan => ({
  plan: writtenPlan("A plan for a test", weeks),
  athlete: { ...PLAN_C.athlete, longestRideMinutes: 300, weeklyMinutesLimit: 900, ...answers },
});

function pageOf(written: WrittenPlan) {
  const page = planPage([{ name: "One plan", origin: "Written for a test.", written }]);
  return { plan: plansOn(page)[0], overview: overviewOn(page)[0] };
}

const kindsIn = ({ lines }: ReturnType<typeof pageOf>["plan"]) => lines.map(([, , kind]) => kind);
const marksIn = ({ weeks }: ReturnType<typeof pageOf>["plan"]) =>
  weeks.map(({ marks }) => marks.join(", "));

describe("the drawn weeks of a plan written for this test", () => {
  const clubRide: WrittenRide = { ...eventRide(SATURDAY, "Club ride", 90), role: "group-ride" };
  const withClubRide = (week: { readonly rides: readonly WrittenRide[] }) => ({
    rides: [...week.rides, clubRide],
  });
  const sweetSpot = keyRide(THURSDAY, "Sweet spot", sets(3, [effort(7.5, at(90))], 3), AROUND);
  const written = planOf(
    [
      withClubRide(loading(4, 150)),
      withClubRide(loading(4, 150)),
      withClubRide(loading(4, 150)),
      EASIER,
      withClubRide(loading(4, 200)),
      withClubRide(loading(4, 200)),
      { rides: [intervals(6, 111.6), sweetSpot, easyRide(SUNDAY, 240)] },
      { rides: [] },
      {
        rides: [
          intervals(2),
          eventRide(THURSDAY, "Tune-up race", 60),
          eventRide(SUNDAY, "Hill Climb", 200),
        ],
      },
    ],
    {
      goal: { kind: "event", date: "1999-03-07" },
      rules: [{ kind: "group-ride", weekday: SATURDAY, minutes: 90, effort: "easy" }],
    },
  );
  const { plan, overview } = pageOf(written);

  it("name the kind of week, or the earliest week that is copied or repeated", () => {
    expect(marksIn(plan)).toEqual([
      "",
      "copy: copy of week 1",
      "copy: copy of week 1",
      "kind: easier",
      "repeat: repeats week 1",
      "copy: copy of week 5",
      "",
      "kind: no rides",
      "kind: taper, event: event ≈ 230",
    ]);
  });

  it("have a line with the key sessions, every copied week and every event", () => {
    const same = "VO2max 4 × 5 min at 110% of FTP";
    expect(plan.lines).toEqual([
      ["1", same, "Loading week"],
      ["2", same, "Copies week 1"],
      ["3", same, "Copies weeks 1 and 2"],
      ["4", "None", "Easier week"],
      ["5", same, "Repeats the key sessions of weeks 1, 2 and 3"],
      ["6", same, "Copies week 5 and repeats the key sessions of weeks 1, 2 and 3"],
      [
        "7",
        "VO2max 6 × 5 min at 112% of FTP; sweet spot 3 × 7.5 min at 90% of FTP",
        "Loading week",
      ],
      ["8", "None", "No rides"],
      ["9", "VO2max 2 × 5 min at 110% of FTP; event: Tune-up race", "Taper; event: Hill Climb"],
    ]);
  });

  it("have bars as high as their load, with the easy part at the bottom", () => {
    const bandsOfWeek = [
      ["estimated", 21.28],
      ["hard", 16.52],
      ["easy", 62.2],
    ];
    const bandsOfLongerWeek = [
      ["estimated", 19.03],
      ["hard", 14.77],
      ["easy", 66.2],
    ];
    const bandsOfWeekSeven = [
      ["hard", 23.24],
      ["moderate", 10.45],
      ["easy", 66.3],
    ];
    const bandsOfEventWeek = [
      ["estimated", 60.27],
      ["hard", 21.82],
      ["easy", 17.92],
    ];
    expect(
      plan.weeks.map(({ number, load, height, bands }) => [number, load, height, bands]),
    ).toEqual([
      ["1", "≈ 298", 89.43, bandsOfWeek],
      ["2", "≈ 298", 89.43, bandsOfWeek],
      ["3", "≈ 298", 89.43, bandsOfWeek],
      ["4", "99", 29.61, [["easy", 100]]],
      ["5", "≈ 333", 100, bandsOfLongerWeek],
      ["6", "≈ 333", 100, bandsOfLongerWeek],
      ["7", "324", 97.37, bandsOfWeekSeven],
      ["8", "0", 0, []],
      ["9", "≈ 114", 34.33, bandsOfEventWeek],
    ]);
  });

  it("compare every week with the heaviest one, also when that is the first", () => {
    const heights = pageOf(planOf([loading(6, 200), loading(4, 150)])).plan.weeks.map(
      ({ height }) => height,
    );
    expect(heights[0]).toBe(100);
    expect(heights[1]).toBeLessThan(100);
  });

  it("say the load of each part to a screen reader", () => {
    expect(plan.weeks.map(({ spoken }) => spoken)).toEqual([
      "Load ≈ 298: easy 185, hard 49, estimated 63.",
      "Load ≈ 298: easy 185, hard 49, estimated 63.",
      "Load ≈ 298: easy 185, hard 49, estimated 63.",
      "Load 99: easy 99.",
      "Load ≈ 333: easy 220, hard 49, estimated 63.",
      "Load ≈ 333: easy 220, hard 49, estimated 63.",
      "Load 324: easy 215, moderate 34, hard 75.",
      "Load 0.",
      "Load ≈ 114: easy 20, hard 25, estimated 69.",
    ]);
  });

  it("are bold in the list when they copy or repeat, and only then", () => {
    const { markup } = weekTable(
      weekViewsOf(
        written,
        weeksNotCopied.run(written.plan, written.athlete, PROVISIONAL_THRESHOLDS),
      ),
    );
    expect([...markup.matchAll(/<strong>([^<]*)<\/strong>/gu)].map(([, text]) => text)).toEqual(
      plan.lines.map(([, , kind]) => kind).filter((kind) => /^(?:Copies|Repeats)/u.test(kind)),
    );
  });

  it("are counted above the bars and in the overview, beside the broken promises", () => {
    expect(plan.copiedWeeks).toBe("4 of 6");
    expect(overview).toEqual(["One plan", "4 of 6", "group-rides-kept, event-on-its-day"]);
  });
});

describe("the drawn weeks of today's plans", () => {
  const KIND_MARKS = { loading: [], recovery: ["easier"], taper: ["taper"], empty: ["no rides"] };

  function expectedWeeks({ plan, athlete }: WrittenPlan) {
    const { weeks } = planFactsOf(plan, athlete, PROVISIONAL_THRESHOLDS);
    const outcome = weeksNotCopied.run(plan, athlete, PROVISIONAL_THRESHOLDS);
    const problems = new Map(
      (outcome.result === "fail" ? outcome.violations : []).map(
        ({ place, problem }) => [place.week, problem] as const,
      ),
    );
    const firstWeekAfter = (words: string, problem: string) =>
      new RegExp(`${words} weeks? (\\d+)`, "u").exec(problem)?.[1];
    const heaviest = Math.max(...weeks.map(({ load }) => load));
    return weeks.map(({ week, kind, load }) => {
      const problem = problems.get(week.number) ?? "";
      const copied = firstWeekAfter("copies", problem);
      const repeated = firstWeekAfter("sessions of", problem);
      const training = trainingIn(week, athlete);
      const estimated = training.some(({ steps }) => steps === null) ? "≈ " : "";
      const events = week.sessions.filter((session) => !training.includes(session));
      const parts = training.map(loadPerBandOf);
      const share = (band: "estimated" | "hard" | "moderate" | "easy") =>
        [band, (100 * sum(parts.map((part) => part[band]))) / load] as const;
      return {
        number: `${week.number}`,
        load: `${estimated}${Math.round(load)}`,
        height: (100 * load) / heaviest,
        bands: [share("estimated"), share("hard"), share("moderate"), share("easy")].filter(
          ([, height]) => height > 0,
        ),
        marks: [
          ...(copied === undefined ? [] : [`copy of week ${copied}`]),
          ...(copied !== undefined || repeated === undefined ? [] : [`repeats week ${repeated}`]),
          ...(problem === "" ? KIND_MARKS[kind] : []),
          ...events.map(
            (session) => `event ≈ ${Math.round(loadOf(session, PROVISIONAL_THRESHOLDS).load)}`,
          ),
        ],
        line: problem === "" ? null : capitalized(problem.replace("the week ", "")),
      };
    });
  }

  it.each(plansForNamedAthletes())("say what the checks say for the %s", (_name, written) => {
    const { plan, overview } = pageOf(written);
    const expected = expectedWeeks(written);
    expect(plan.weeks.map(({ number }) => number)).toEqual(expected.map(({ number }) => number));
    for (const [index, { load, height, bands, marks, line }] of expected.entries()) {
      const drawn = plan.weeks[index];
      expect(drawn.load).toBe(load);
      expect(drawn.height).toBeCloseTo(height, 1);
      expect(drawn.bands.map(([band]) => band)).toEqual(bands.map(([band]) => band));
      for (const [place, [, share]] of bands.entries())
        expect(drawn.bands[place][1]).toBeCloseTo(share, 1);
      expect(drawn.marks.map((mark) => mark.split(": ")[1])).toEqual(marks);
      if (line !== null) expect(plan.lines[index][2].split(";")[0]).toBe(line);
    }
    const copied = expected.filter(({ line }) => line !== null).length;
    const { loading: loadingWeeks } = planFactsOf(
      written.plan,
      written.athlete,
      PROVISIONAL_THRESHOLDS,
    );
    expect(plan.copiedWeeks).toBe(`${copied} of ${loadingWeeks.length}`);
    expect(overview[1]).toBe(plan.copiedWeeks);
  });
});

describe("the row of a plan in the overview", () => {
  it.each([
    ["Plan A", PLAN_A, ["0 of 8", "weekly-hours (disputed)"]],
    ["Plan B", PLAN_B, ["0 of 7", "none"]],
    ["a plan of one week", planOf([loading(4, 150)]), ["does not apply", "length-as-asked"]],
  ])("names the copied weeks and the broken promises of %s", (_name, written, row) => {
    expect(pageOf(written).overview.slice(1)).toEqual(row);
  });
});

describe("a week that cannot be compared, because a hard ride has no steps", () => {
  const unknown = (long: number) => ({
    rides: [withoutSteps(intervals(4)), easyRide(THURSDAY, 80), easyRide(SUNDAY, long)],
  });
  const MISSING = "missing: the steps of a hard ride";

  it("is not shown as a checked week when another week is a copy", () => {
    const { plan, overview } = pageOf(planOf([loading(4, 150), loading(4, 150), unknown(150)]));
    expect(marksIn(plan)).toEqual(["", "copy: copy of week 1", "unchecked: not checked"]);
    expect(kindsIn(plan)[2]).toBe(`Loading week; not checked for copies, ${MISSING}`);
    expect(plan.copiedWeeks).toBe(`1 of 3, and 1 not checked, ${MISSING}`);
    expect(overview[1]).toBe(plan.copiedWeeks);
  });

  it("is marked when nothing else is a copy, and the count is not a number then", () => {
    const { plan } = pageOf(planOf([loading(4, 150), unknown(150)]));
    expect(marksIn(plan)).toEqual(["", "unchecked: not checked"]);
    expect(plan.copiedWeeks).toBe(`not measurable, ${MISSING}`);
  });

  it("does not hide that a later week is a copy of a week with steps", () => {
    const { plan } = pageOf(planOf([unknown(150), loading(4, 150), loading(4, 150)]));
    expect(marksIn(plan)).toEqual(["", "unchecked: not checked", "copy: copy of week 2"]);
    expect(kindsIn(plan)[2]).toBe("Copies week 2");
    expect(plan.copiedWeeks).toBe(`1 of 3, and 1 not checked, ${MISSING}`);
  });

  it("leaves a week alone whose easy rides already show that it is new", () => {
    const { plan } = pageOf(
      planOf([loading(4, 150), loading(4, 150), unknown(190), loading(5, 230)]),
    );
    expect(marksIn(plan)).toEqual(["", "copy: copy of week 1", "", ""]);
    expect(plan.copiedWeeks).toBe("1 of 4");
  });

  it("also leaves a later week open that may be a copy of it", () => {
    const { plan } = pageOf(planOf([loading(4, 150), unknown(190), loading(5, 190)]));
    expect(marksIn(plan)).toEqual(["", "", "unchecked: not checked"]);
  });

  it("is marked also when that ride has 0 minutes, because the check asks for its steps too", () => {
    const { rides } = loading(4, 150);
    const empty = withoutSteps(easyRide(SATURDAY, 0));
    const { plan } = pageOf(planOf([{ rides }, { rides: [...rides, empty] }]));
    expect(marksIn(plan)).toEqual(["", "unchecked: not checked"]);
  });

  it("is marked also when a week before it can never be a copy of it", () => {
    const withoutKeySession = { rides: [easyRide(THURSDAY, 100), easyRide(SUNDAY, 200)] };
    const { plan } = pageOf(planOf([withoutKeySession, EASIER, loading(4, 150), unknown(150)]));
    expect(marksIn(plan)).toEqual(["", "kind: easier", "", "unchecked: not checked"]);
  });

  it("is not marked because its minutes are those of another week in one ride", () => {
    const threeRides = {
      rides: [easyRide(TUESDAY, 80), easyRide(THURSDAY, 80), easyRide(SUNDAY, 90)],
    };
    const oneLongRide = {
      rides: [easyRide(SUNDAY, 250), withoutSteps(easyRide(THURSDAY, 5))],
    };
    const { plan } = pageOf(planOf([threeRides, threeRides, oneLongRide]));
    expect(marksIn(plan)).toEqual(["", "copy: copy of week 1", ""]);
  });

  it("is found exactly when the check itself misses an input", () => {
    const strippedOf = ({ plan, athlete }: WrittenPlan, every: number): WrittenPlan => {
      const weeks: ScorecardPlan["weeks"] = plan.weeks.map((week) => ({
        ...week,
        sessions: week.sessions.map((session, index) =>
          (week.number + index) % every === 0
            ? { ...session, steps: null, statedEffort: index % 2 === 0 ? "hard" : null }
            : session,
        ),
      }));
      return { athlete, plan: { ...plan, weeks } };
    };
    const isOpen = (written: WrittenPlan) =>
      copyCheckThatNeverFails(written).result === "not-measurable";
    const open = planOf([loading(4, 150), loading(4, 150), unknown(150)]);
    const closed = planOf([loading(4, 150), loading(4, 150), unknown(190)]);
    expect([open, closed].map(isOpen)).toEqual([true, false]);
    const random = plansForRandomAthletes(SEED, RANDOM_ATHLETES).map((written, index) =>
      strippedOf(written, 5 + (index % 20)),
    );
    for (const written of [open, closed, ...random])
      expect(missingInputPerWeek(written).size > 0).toBe(isOpen(written));
  });
});
