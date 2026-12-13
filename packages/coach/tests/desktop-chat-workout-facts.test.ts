import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  desktopWorkoutCard,
  type DesktopWorkoutCardHarness,
} from "./helpers/desktop-workout-card.js";

const minutes = (value: number) => ({ value, unit: "minutes" });
const watts = (value: number) => ({ kind: "watts", value });
const WARM_UP = {
  type: "ramp",
  duration: minutes(10),
  power: { kind: "watts", low: 90, high: 100 },
  label: "Warm-up",
};
const FOUR_BY_TEN = [
  WARM_UP,
  {
    type: "set",
    repeat: 4,
    interval: { type: "interval", duration: minutes(10), power: watts(120), label: "Hard" },
    recovery: { type: "recovery", duration: minutes(10), power: watts(100), label: "Easy" },
  },
];
const GROUP_RIDE = [
  { ...WARM_UP, duration: minutes(15) },
  {
    type: "set",
    repeat: 5,
    interval: { type: "interval", duration: minutes(4), power: watts(130), label: "Surge" },
    recovery: { type: "steady", duration: minutes(6), power: watts(100) },
  },
  { type: "steady", duration: minutes(45), power: watts(105), label: "Endurance" },
  { type: "cooldown", duration: minutes(10), power: watts(90) },
];
const WORDS = "Stop if your knee hurts";

describe("the athlete sees everything that Send writes", () => {
  let chat: DesktopWorkoutCardHarness;
  let turn = 0;

  beforeEach(async () => {
    chat = await desktopWorkoutCard();
  });
  afterEach(() => chat.close());

  async function shown(change: unknown) {
    const result = await chat.prepared(
      `turn-${++turn}`,
      await chat.toolInput({ preparation: { kind: "complete", changes: [change] } }),
    );
    if (result.kind !== "prepared") throw new Error(result.message);
    const [workout] = (await chat.view()).workouts;
    if (workout === undefined) throw new Error("The card has no workout.");
    return workout;
  }
  const cycling = async (steps: unknown[]) =>
    (await shown({ kind: "add-cycling", date: "1998-03-05", workout: { name: "Ride", steps } }))
      .after;
  const sentWorkout = (change: object = {}) =>
    chat.calendar.add({
      category: "WORKOUT",
      name: "Endurance",
      startDateLocal: "1998-03-06T00:00:00",
      movingTime: 3_600,
      icuTrainingLoad: 50,
      description: "Main set\n- 60m 60%",
      workoutDoc: { steps: [{ duration: 3_600, power: { value: 60, units: "%ftp" } }] } as never,
      tags: [COACH_EVENT_TAG],
      ...change,
    });
  const edited = (patch: object, change?: object) =>
    shown({ kind: "edit", eventId: sentWorkout(change).id, patch });

  describe("the power range", () => {
    it.each([
      ["board B20, from its ramp to its intervals", FOUR_BY_TEN, "watts", 90, 120],
      ["board B22, with a surge, a warm-up and a cool-down", GROUP_RIDE, "watts", 90, 130],
      [
        "percent of FTP",
        [
          {
            type: "steady",
            duration: minutes(45),
            power: { kind: "percent_ftp", low: 60, high: 70 },
          },
        ],
        "percent_ftp",
        60,
        70,
      ],
      [
        "power zones",
        [
          { type: "steady", duration: minutes(45), power: { kind: "zone", value: 2 } },
          { type: "steady", duration: minutes(10), power: { kind: "zone", low: 3, high: 4 } },
        ],
        "zone",
        2,
        4,
      ],
    ])("covers the whole workout: %s", async (_name, steps, unit, low, high) => {
      expect((await cycling(steps))?.power).toEqual({ unit, low, high });
    });

    it("is empty when one workout mixes two units, or names no power", async () => {
      const percent = { kind: "percent_ftp", value: 50 };
      const mixed = [WARM_UP, { type: "steady", duration: minutes(5), power: percent }];
      expect((await cycling(mixed))?.power).toBeNull();
      await chat.press("cancel");
      expect(
        (
          await edited(
            { name: "Easy" },
            { description: "Main set\n- 60m", workoutDoc: { steps: [] } },
          )
        ).after?.power,
      ).toBeNull();
    });
  });

  describe("the names of the steps", () => {
    it("come from the saved steps, also on a ramp", async () => {
      const facts = await cycling(GROUP_RIDE);
      expect(facts?.steps).toMatchObject([
        { label: "Warm-up", intent: "steady", target: { kind: "ramp", from: 90, to: 100 } },
        {
          times: 5,
          steps: [
            { label: "Surge", intent: "work" },
            { label: null, intent: "steady" },
          ],
        },
        { label: "Endurance", intent: "steady" },
        { label: null, intent: "cooldown" },
      ]);
      expect(facts?.description).toBeNull();
    });

    it.each([
      ["keep the heart rate under 140 bpm", null],
      ["60-70% HR easy", "Main set\n- 45m 60-70% HR easy"],
    ])(
      "a name that reads like a target does not empty the steps, and shows as written: %s",
      async (label, description) => {
        const facts = await cycling([{ type: "steady", duration: minutes(45), label }]);
        expect(facts?.steps).toMatchObject([{ seconds: 2_700, label, target: { kind: "free" } }]);
        expect(facts?.description).toBe(description);
      },
    );

    it("an unnamed ramp at the start is a warm-up, and no other ramp is", async () => {
      const { label: _label, ...ramp } = WARM_UP;
      const ride = { type: "steady", duration: minutes(45), power: watts(105) };
      const intents = (steps: unknown) =>
        expect.objectContaining({
          steps: (steps as string[]).map((intent) =>
            expect.objectContaining({ label: null, intent }),
          ),
        });
      expect(await cycling([ramp, ride, ramp])).toEqual(intents(["warmup", "steady", "steady"]));
      await chat.press("cancel");
      expect(await cycling([ramp])).toEqual(intents(["steady"]));
      await chat.press("cancel");
      expect(await cycling([ride, ramp])).toEqual(intents(["steady", "steady"]));
      await chat.press("cancel");
      const description = "Main set\n- 10m ramp 90-100w\n- 45m 105w";
      const { before } = await edited({ name: "Easy" }, { description, workoutDoc: { steps: [] } });
      expect(before).toEqual(intents(["warmup", "steady"]));
    });

    it("come from a sent workout too", async () => {
      const description = "Main set\n- 10m ramp 90-100w Warm-up\n- 45m 105w Endurance";
      const { before } = await edited({ name: "Easy" }, { description, workoutDoc: { steps: [] } });
      expect(before).toMatchObject({
        description: null,
        steps: [{ label: "Warm-up" }, { label: "Endurance" }],
        power: { unit: "watts", low: 90, high: 105 },
      });
    });
  });

  describe("a change", () => {
    it.each([
      ["date", { date: "1998-03-07" }, { date: "1998-03-07" }],
      ["name", { name: "Easy" }, { name: "Easy" }],
      ["duration", { durationSeconds: 1_800 }, { durationSeconds: 1_800 }],
      ["training load", { trainingLoad: 200 }, { trainingLoad: 200 }],
      [
        "description",
        { description: `- 60m 60%\n\n${WORDS}` },
        { description: `- 60m 60%\n\n${WORDS}` },
      ],
    ])("of only the %s looks different before and after", async (_field, patch, after) => {
      const workout = await edited(patch);
      expect(workout.before).toMatchObject({ trainingLoad: 50, description: null });
      expect(workout.after).toEqual({ ...workout.before, ...after });
    });
  });

  it("a new workout says if it is a ride or strength, and a change leaves the type alone", async () => {
    const workout = { name: "Ride", steps: [WARM_UP] };
    const ride = await shown({ kind: "add-cycling", date: "1998-03-05", workout });
    expect(ride.sport).toBe("cycling");
    await chat.press("cancel");
    expect((await edited({ name: "Easy" })).sport).toBeNull();
  });

  describe("the text of a workout", () => {
    it("a strength workout shows its type and its description", async () => {
      const { sport, after } = await shown({
        kind: "add-strength",
        date: "1998-03-05",
        name: "Legs",
        durationMinutes: 40,
        effort: "Moderate",
        description: "Squats and lunges",
        trainingLoad: 30,
      });
      expect(sport).toBe("strength");
      expect(after).toMatchObject({
        description: "Moderate\n\nSquats and lunges",
        trainingLoad: 30,
        steps: [],
      });
    });

    it.each([
      ["a plain note", `- 60m 60%\n\n${WORDS}`, { steps: [{ seconds: 3_600 }] }],
      ["the name of a repeat", "Big climbs 2x\n- 5m 90%\n- 5m 50%", { steps: [{ times: 2 }] }],
      ["three steps in a repeat", "2x\n- 5m 90%\n- 5m 50%\n- 1m", { steps: [{ times: 2 }] }],
      ["a heart rate", "- 60m 140-150bpm", {}],
      ["a target that Chat cannot read", "- 60m 70% HR", { steps: [] }],
    ])(
      "stays on the card when the steps do not say it all: %s",
      async (_name, description, also) => {
        const { before } = await edited(
          { name: "Easy" },
          { description, workoutDoc: { steps: [] } },
        );
        expect(before).toMatchObject({ description, ...also });
      },
    );

    it("stays on the card when the saved steps say something else", async () => {
      const { before } = await edited({ name: "Easy" }, { description: "Main set\n- 60m 75%" });
      expect(before).toMatchObject({
        description: "Main set\n- 60m 75%",
        steps: [{ target: { low: 60, high: 60 } }],
      });
    });
  });
});
