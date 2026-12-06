import { describe, expect, it } from "vitest";
import {
  missedWorkoutCardId,
  morningCheckCardId,
  syncProblemCardId,
  weekReviewCardId,
} from "@enduragent/coach-contract";
import { cardResolvedEntryId } from "../src/coach-timeline/card-records.js";
import { dateKeyOfMsIn } from "../src/plan-calendar-operations.js";
import { readPlanWeeks } from "../src/proactive-cards/plan-weeks.js";
import {
  MONDAY,
  PLAN_ID,
  at,
  planWorkout,
  proactiveHarness,
  workoutId,
  type ProactiveHarness,
} from "./helpers/proactive-harness.js";

const TUESDAY = MONDAY + 1;
const WEDNESDAY = MONDAY + 2;
const THURSDAY = MONDAY + 3;
const SATURDAY = MONDAY + 5;
const SUNDAY = MONDAY + 6;
const NEXT_MONDAY = 19980316;

async function outcomes(h: ProactiveHarness, now: number) {
  const read = await readPlanWeeks({
    store: h.store,
    cards: h.cards,
    identity: {
      deviceId: async () => "outcome-device",
      newUlid: () => `${"0".repeat(25)}Z`,
      hlcStamp: () => ({ physicalMs: now, counter: 0 }),
    },
    todayDateKey: () => dateKeyOfMsIn(() => "UTC")(now),
    dateKeyOfMs: dateKeyOfMsIn(() => "UTC"),
  });
  return Object.fromEntries(
    (read.plan?.workouts ?? []).map((workout) => [workout.name, workout.outcome.kind]),
  );
}

describe("the missed-workout card", () => {
  it("posts one card for yesterday's miss, only after a sync that started after that day", async () => {
    const h = await proactiveHarness({
      startsAt: at(TUESDAY, "21:00"),
      workouts: [
        planWorkout(1, MONDAY, "Endurance"),
        planWorkout(2, TUESDAY, "Threshold intervals", 4_500),
        planWorkout(3, THURSDAY, "Tempo", 3_600),
        planWorkout(4, SATURDAY, "Long ride", 9_000),
      ],
    });
    await h.ride(1, MONDAY);
    await h.confirm(1, 1, MONDAY);
    await h.recordSync(at(TUESDAY, "21:00"));
    h.setNow(at(WEDNESDAY, "06:00"));
    h.proactive.start();
    await h.proactive.settled();
    expect(await h.entries(), "a sync on Tuesday does not cover Tuesday").toEqual([]);

    await h.goodSync(at(WEDNESDAY, "06:05"));
    await h.goodSync(at(WEDNESDAY, "09:00"));

    const cardId = missedWorkoutCardId("1998-03-10");
    expect(await h.entries()).toEqual([
      {
        id: cardId,
        kind: "card",
        card: {
          cardType: "missed-workout",
          localDay: "1998-03-10",
          workouts: [
            { planWorkoutId: workoutId(2), name: "Threshold intervals", durationS: 4_500 },
          ],
          week: { done: 1, counted: 2 },
          next: { localDay: "1998-03-12", name: "Tempo", durationS: 3_600 },
          actions: ["move-it", "drop-it", "swap-it"],
        },
      },
    ]);
    expect(await h.modelLine(cardId)).toBe(
      "[Card 11 Mar 06:05] The app showed the athlete a missed-workout card: no ride synced for Tue 10 Mar's Threshold intervals (1 h 15 min). This week: 1 of 2 done. Next workout: Thu 12 Mar Tempo (1 h 0 min).",
    );
  });

  it("lists every workout missed yesterday, longest first", async () => {
    const h = await proactiveHarness({
      startsAt: at(WEDNESDAY, "06:00"),
      workouts: [
        planWorkout(1, TUESDAY, "Recovery spin", 1_800),
        planWorkout(2, TUESDAY, "Threshold intervals", 4_500),
      ],
    });
    await h.goodSync();
    expect((await h.entries())[0]?.card).toMatchObject({
      workouts: [
        { name: "Threshold intervals", durationS: 4_500 },
        { name: "Recovery spin", durationS: 1_800 },
      ],
      week: { done: 0, counted: 2 },
      next: null,
    });
  });

  it("posts none for a moved, removed or Is this it? workout, nor for an older day", async () => {
    const h = await proactiveHarness({
      startsAt: at(WEDNESDAY, "06:00"),
      workouts: [
        planWorkout(1, TUESDAY, "Removed by you"),
        planWorkout(2, TUESDAY, "Waiting for Is this it"),
        planWorkout(3, TUESDAY, "Ridden a day early"),
        planWorkout(4, MONDAY, "Missed on Monday"),
      ],
    });
    await h.removeByYou(1, TUESDAY);
    await h.ride(2, TUESDAY);
    await h.ride(3, MONDAY);
    await h.confirm(3, 3, MONDAY);
    await h.goodSync();

    expect(await outcomes(h, at(WEDNESDAY, "06:00"))).toEqual({
      "Removed by you": "removed-by-you",
      "Waiting for Is this it": "is-this-it",
      "Ridden a day early": "moved",
      "Missed on Monday": "missed",
    });
    expect(await h.entries()).toEqual([]);
  });

  it("leaves a miss on the week's last day to the week review", async () => {
    const h = await proactiveHarness({
      startsAt: at(NEXT_MONDAY, "06:00"),
      workouts: [planWorkout(1, WEDNESDAY, "Tempo"), planWorkout(2, SUNDAY, "Long ride", 9_000)],
    });
    await h.ride(1, WEDNESDAY);
    await h.confirm(1, 1, WEDNESDAY);
    await h.goodSync();

    const entries = await h.entries();
    expect(entries.map((entry) => entry.id)).toEqual([weekReviewCardId(PLAN_ID, 1)]);
    expect(entries[0]?.card).toMatchObject({ facts: { workouts: { done: 1, counted: 2 } } });
    expect(h.writeWeekReview.mock.calls[0]?.[0].workouts).toEqual([
      { date: "1998-03-11", name: "Tempo", durationS: 3_600, outcome: "done-as-planned" },
      { date: "1998-03-15", name: "Long ride", durationS: 9_000, outcome: "missed" },
    ]);
  });
});

describe("the week-review card", () => {
  const weekWorkouts = [
    planWorkout(1, TUESDAY, "Sweet spot"),
    planWorkout(2, THURSDAY, "Threshold"),
    planWorkout(3, SATURDAY, "Long ride"),
    planWorkout(4, NEXT_MONDAY + 1, "Threshold 4 x 8 min", 4_500),
    planWorkout(5, NEXT_MONDAY + 3, "Tempo", 5_400),
    planWorkout(6, NEXT_MONDAY + 5, "Long ride", 9_000),
    planWorkout(7, NEXT_MONDAY + 6, "Recovery spin", 1_800),
  ];

  async function finishedWeek(startsAt: number) {
    const h = await proactiveHarness({ startsAt, workouts: weekWorkouts });
    await h.ride(1, TUESDAY);
    await h.confirm(1, 1, TUESDAY);
    await h.ride(3, SATURDAY);
    await h.confirm(3, 3, SATURDAY);
    await h.wellness(MONDAY, { fitness: 40, fatigue: 48 });
    await h.wellness(SUNDAY, { fitness: 42, fatigue: 56 });
    return h;
  }

  it("posts once per Training Week, once a sync covers the week's last day", async () => {
    const h = await finishedWeek(at(SUNDAY, "21:00"));
    await h.recordSync(at(SUNDAY, "21:00"));
    h.setNow(at(NEXT_MONDAY, "05:00"));
    h.proactive.start();
    await h.proactive.settled();
    expect(await h.entries(), "Sunday's sync does not cover Sunday").toEqual([]);

    await h.goodSync(at(NEXT_MONDAY, "06:00"));
    await h.goodSync(at(NEXT_MONDAY, "10:00"));

    const cardId = weekReviewCardId(PLAN_ID, 1);
    expect(await h.entries()).toEqual([
      {
        id: cardId,
        kind: "card",
        card: {
          cardType: "week-review",
          planId: PLAN_ID,
          week: 1,
          startDay: "1998-03-09",
          endDay: "1998-03-15",
          facts: {
            workouts: { done: 2, counted: 3 },
            time: { doneS: 7_080, plannedS: 10_800 },
            load: 104,
            form: { first: -8, last: -14 },
          },
          nextWeek: {
            startDay: "1998-03-16",
            workouts: [
              { localDay: "1998-03-17", name: "Threshold 4 x 8 min", durationS: 4_500 },
              { localDay: "1998-03-19", name: "Tempo", durationS: 5_400 },
              { localDay: "1998-03-21", name: "Long ride", durationS: 9_000 },
            ],
          },
          body: "A solid week. Saturday's long ride matters most next.",
          actions: ["open-calendar", "ask-about-next-week"],
        },
      },
    ]);
    expect(h.writeWeekReview).toHaveBeenCalledTimes(1);
    expect(h.writeWeekReview.mock.calls[0]?.[0]).toMatchObject({
      week: 1,
      facts: {
        workoutsDone: 2,
        workoutsCounted: 3,
        riddenS: 7_080,
        plannedS: 10_800,
        load: 104,
        formFirstDay: -8,
        formLastDay: -14,
      },
      nextWeek: [
        { date: "1998-03-17", name: "Threshold 4 x 8 min" },
        { date: "1998-03-19", name: "Tempo" },
        { date: "1998-03-21", name: "Long ride" },
      ],
    });
    expect(await h.modelLine(cardId)).toBe(
      "[Card 16 Mar 06:00] The app showed the athlete a week review for Training Week 1 (Mon 9 Mar – Sun 15 Mar): workouts 2 of 3 done, time 1 h 58 min of 3 h 0 min, load 104, Form -8 → -14. Next week's longest workouts: Tue 17 Mar Threshold 4 x 8 min (1 h 15 min), Thu 19 Mar Tempo (1 h 30 min), Sat 21 Mar Long ride (2 h 30 min). Your note: A solid week. Saturday's long ride matters most next.",
    );
  });

  it("never posts without a Plan", async () => {
    const h = await proactiveHarness({ startsAt: at(NEXT_MONDAY, "06:00"), plan: false });
    await h.goodSync();
    expect(await h.entries()).toEqual([]);
    expect(h.writeWeekReview).not.toHaveBeenCalled();
  });

  it.each([
    [NEXT_MONDAY + 2, true],
    [NEXT_MONDAY + 3, false],
  ])("on %i, with no covering sync before, posts: %s", async (day, posts) => {
    const h = await finishedWeek(at(SATURDAY, "08:00"));
    await h.goodSync(at(SATURDAY, "08:00"));
    await h.goodSync(at(day, "07:00"));
    expect(
      (await h.entries())
        .map((entry) => entry.id)
        .filter((id) => id.startsWith("card:week-review:")),
    ).toEqual(posts ? [weekReviewCardId(PLAN_ID, 1)] : []);
  });

  it.each([
    ["the writer fails", { weekWriter: async () => Promise.reject(new Error("no text")) }],
    ["the writer is unavailable", { writerAvailable: false }],
  ])("posts the facts with no note when %s", async (_case, writer) => {
    const h = await proactiveHarness({
      startsAt: at(NEXT_MONDAY, "06:00"),
      workouts: weekWorkouts,
      ...writer,
    });
    await h.goodSync();
    expect((await h.entries())[0]?.card).toMatchObject({
      cardType: "week-review",
      facts: { workouts: { done: 0, counted: 3 }, time: { doneS: 0, plannedS: 10_800 } },
      body: null,
    });
  });
});

describe("cards that arrive together", () => {
  it("post in order: sync problem, week review, missed workout, morning check", async () => {
    const h = await proactiveHarness({
      startsAt: at(SATURDAY, "06:00"),
      workouts: [
        planWorkout(1, WEDNESDAY, "Tempo"),
        planWorkout(2, NEXT_MONDAY, "Endurance"),
        planWorkout(3, NEXT_MONDAY + 1, "Sweet spot"),
      ],
    });
    await h.recordSync(at(SATURDAY, "06:00"));
    await h.failedSync(at(NEXT_MONDAY, "07:00"));
    await h.wellness(NEXT_MONDAY + 1, { fitness: 40, fatigue: 45, hrv: 61 });
    await h.goodSync(at(NEXT_MONDAY + 1, "07:00"));

    const problem = syncProblemCardId(at(NEXT_MONDAY, "07:00"));
    expect((await h.entries()).map((entry) => entry.id)).toEqual([
      problem,
      cardResolvedEntryId(problem),
      weekReviewCardId(PLAN_ID, 1),
      missedWorkoutCardId("1998-03-16"),
      morningCheckCardId("1998-03-17"),
    ]);
  });
});
