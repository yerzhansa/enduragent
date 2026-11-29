import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  PlanCreationDraftWorkoutSchema,
  PlanWorkoutContentSchema,
  type PlanCreationDraftWorkout,
  type PlanWorkoutBlock,
  type PlanWorkoutContent,
  type PlanWorkoutStep,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  addCivilDays,
  createPlanRepository,
  createPlanWorkoutNoteRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { runMigrations, type MigratorStore, type SqlStore } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { workoutContent } from "@enduragent/sport-cycling";
import { landIcuRideSettings } from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { storeOwnerFingerprint } from "../src/account-identity.js";
import { createPlanningReadService } from "../src/planning-read-service.js";

const PLAN_ID = "01J60HFQ7T0000000000000000";
const WORKOUT_ID = "01J60HFQ7T0000000000000001";
const NOW = Date.parse("2026-08-26T12:00:00.000Z");

describe("Planning read service", () => {
  let store: SqlStore & MigratorStore;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
  });

  afterEach(async () => store.close());

  it("returns an explicit no-Plan state", async () => {
    await expect(
      createPlanningReadService({ store, timezone: "UTC", now: () => NOW }).getPlanningReadModel(
        {},
      ),
    ).resolves.toEqual({ schemaVersion: 1, status: "no-plan", asOfDateKey: 20260826, plan: null });
  });

  it("projects the current week, Planning-owned phase, and today Workout", async () => {
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Twelve-week base",
        primaryGoal: "Build consistency",
        startDateKey: 20260824,
        targetDateKey: null,
        status: "active",
        kind: "full_plan",
        totalWeeks: 12,
        weekStartDay: 1,
        structureJson: JSON.stringify({
          phases: [
            { name: "Base", durationWeeks: 4 },
            { name: "Build", durationWeeks: 8 },
          ],
        }),
        createdAtMs: NOW - 1_000,
        updatedAtMs: NOW,
        deviceId: "desktop",
        hlcPhysicalMs: NOW,
        hlcCounter: 0,
      },
      [
        {
          id: WORKOUT_ID,
          planId: PLAN_ID,
          dateKey: 20260826,
          sport: "cycling",
          name: "Tempo builder",
          durationS: 3_600,
          structureJson: JSON.stringify({
            targets: "3 × 8 min · 85–90% FTP",
            purpose: "Sustainable power",
            safetyGuardrail: "Stop if the warm-up feels wrong",
          }),
          origin: "coach",
          deviceId: "desktop",
          hlcPhysicalMs: NOW,
          hlcCounter: 1,
        },
      ],
    );

    const result = await createPlanningReadService({
      store,
      timezone: "UTC",
      now: () => NOW,
    }).getPlanningReadModel({});

    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new TypeError();
    expect(result.plan).toMatchObject({
      id: PLAN_ID,
      currentWeek: 1,
      totalWeeks: 12,
      phase: "Base",
      weekStartDateKey: 20260824,
      weekEndDateKey: 20260830,
      todayWorkout: {
        id: WORKOUT_ID,
        name: "Tempo builder",
        targets: "3 × 8 min · 85–90% FTP",
        purpose: "Sustainable power",
        safetyGuardrail: "Stop if the warm-up feels wrong",
      },
    });
    expect(result.plan.workouts).toHaveLength(1);
  });
});

describe("the athlete's notes for the coach in the planning read", () => {
  const MONDAY = 19980105;
  const SAVED_AT = Date.parse("1998-01-04T18:30:00.000Z");
  let store: SqlStore & MigratorStore;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    const days = Array.from({ length: 84 }, (_, index) => addCivilDays(MONDAY, index));
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Synthetic base",
        primaryGoal: "Ride longer",
        startDateKey: MONDAY,
        targetDateKey: null,
        status: "active",
        kind: "full_plan",
        totalWeeks: 12,
        weekStartDay: 1,
        structureJson: "{}",
        createdAtMs: SAVED_AT,
        updatedAtMs: SAVED_AT,
        deviceId: "desktop",
        hlcPhysicalMs: SAVED_AT,
        hlcCounter: 0,
      },
      days.map((dateKey) => ({
        id: String(dateKey).padStart(26, "0"),
        planId: PLAN_ID,
        dateKey,
        sport: "cycling",
        name: `Endurance ${dateKey}`,
        durationS: 3_600,
        structureJson: "{}",
        origin: "coach" as const,
        deviceId: "desktop",
        hlcPhysicalMs: SAVED_AT,
        hlcCounter: 0,
      })),
    );
    const notes = createPlanWorkoutNoteRepository(store);
    const noted = [19980106, 19980108, ...days.filter((day) => day >= 19980112).slice(0, 22)];
    for (const dateKey of [...noted].reverse()) {
      await notes.save(String(dateKey).padStart(26, "0"), {
        text: `Note for ${dateKey}`,
        savedAtMs: SAVED_AT,
      });
    }
  });

  afterEach(async () => store.close());

  const read = async (today: string) => {
    const result = await createPlanningReadService({
      store,
      timezone: "UTC",
      now: () => Date.parse(`${today}T12:00:00.000Z`),
    }).getPlanningReadModel({});
    if (result.status !== "ready") throw new TypeError("Expected a Plan");
    return result.plan;
  };

  it("gives each workout of the current week its note, and lists the 20 nearest later notes once", async () => {
    const plan = await read("1998-01-07");
    expect(
      plan.workouts.map((workout) => [workout.dateKey, workout.athleteNote?.text ?? null]),
    ).toEqual([
      [19980105, null],
      [19980106, "Note for 19980106"],
      [19980107, null],
      [19980108, "Note for 19980108"],
      [19980109, null],
      [19980110, null],
      [19980111, null],
    ]);
    expect(plan.workouts[1]?.athleteNote).toEqual({
      text: "Note for 19980106",
      savedAt: "1998-01-04T18:30:00.000Z",
    });
    expect(plan.workouts[0]).not.toHaveProperty("athleteNote");
    expect(plan.upcomingNotes).toHaveLength(20);
    expect(plan.upcomingNotes?.[0]).toEqual({
      planWorkoutId: "19980112".padStart(26, "0"),
      dateKey: 19980112,
      name: "Endurance 19980112",
      text: "Note for 19980112",
      savedAt: "1998-01-04T18:30:00.000Z",
    });
    const dates = plan.upcomingNotes?.map((note) => note.dateKey) ?? [];
    expect(dates).toEqual([...dates].sort((left, right) => left - right));
    expect(dates.every((dateKey) => dateKey > 19980111)).toBe(true);
    expect(dates.at(-1)).toBe(addCivilDays(19980112, 19));
    expect(plan.upcomingNotesLeftOut).toBe(2);
  });

  it("lists notes from today when the Plan has not started yet", async () => {
    const plan = await read("1998-01-02");
    expect(plan.currentWeek).toBeNull();
    expect(plan.workouts).toEqual([]);
    expect(plan.upcomingNotes?.slice(0, 3).map((note) => note.dateKey)).toEqual([
      19980106, 19980108, 19980112,
    ]);
    expect(plan.upcomingNotesLeftOut).toBe(4);
  });

  it("lists no notes and leaves none out when no workout has one", async () => {
    await store.run("DELETE FROM plan_workout_note");
    const plan = await read("1998-01-07");
    expect(plan.workouts.some((workout) => "athleteNote" in workout)).toBe(false);
    expect(plan.upcomingNotes).toEqual([]);
    expect(plan.upcomingNotesLeftOut).toBe(0);
  });
});

describe("the coach reads each Chat Plan workout's content in the planning read", () => {
  const MONDAY = 19980105;
  const SAVED_AT = Date.parse("1998-01-04T18:30:00.000Z");
  let store: SqlStore & MigratorStore;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
  });

  afterEach(async () => store.close());

  function row(dateKey: number, name: string, structure: object): PlanWorkoutRecord {
    return {
      id: String(dateKey).padStart(26, "0"),
      planId: PLAN_ID,
      dateKey,
      sport: "Ride",
      name,
      durationS: 3_600,
      structureJson: canonicalJson(structure),
      origin: "coach",
      deviceId: "desktop",
      hlcPhysicalMs: SAVED_AT,
      hlcCounter: 0,
    };
  }

  function chatRow(
    dateKey: number,
    kind: PlanCreationDraftWorkout["kind"],
    minutes: number,
  ): PlanWorkoutRecord {
    const digits = String(dateKey);
    const content = workoutContent(kind, minutes);
    const workout = PlanCreationDraftWorkoutSchema.parse({
      id: `w${dateKey}`,
      name: `${kind} ${minutes}`,
      kind,
      date: `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`,
      minutes,
      pinned: kind === "event",
      guidance: "Use your confirmed FTP of 210 W",
      power: 210,
      ...(content === undefined ? {} : { content }),
    });
    return { ...row(dateKey, workout.name, workout), durationS: minutes * 60 };
  }

  async function seed(workouts: readonly PlanWorkoutRecord[]): Promise<void> {
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Synthetic base",
        primaryGoal: "Ride longer",
        startDateKey: MONDAY,
        targetDateKey: null,
        status: "active",
        kind: "full_plan",
        totalWeeks: 12,
        weekStartDay: 1,
        structureJson: "{}",
        createdAtMs: SAVED_AT,
        updatedAtMs: SAVED_AT,
        deviceId: "desktop",
        hlcPhysicalMs: SAVED_AT,
        hlcCounter: 0,
      },
      workouts,
    );
  }

  const read = async () => {
    const result = await createPlanningReadService({
      store,
      timezone: "UTC",
      now: () => Date.parse("1998-01-07T12:00:00.000Z"),
    }).getPlanningReadModel({});
    if (result.status !== "ready") throw new TypeError("Expected a Plan");
    return result.plan;
  };

  it("gives each workout with content an English purpose and its steps in % only, never its guidance", async () => {
    await seed([
      chatRow(19980105, "hard", 45),
      chatRow(19980106, "hard", 20),
      chatRow(19980107, "endurance", 60),
      chatRow(19980108, "long", 100),
      chatRow(19980109, "easy", 30),
      chatRow(19980110, "easy", 10),
      chatRow(19980111, "event", 60),
    ]);
    const plan = await read();
    expect(
      plan.workouts.map(({ name, purpose, targets, safetyGuardrail }) => ({
        name,
        purpose,
        targets,
        safetyGuardrail,
      })),
    ).toEqual([
      {
        name: "hard 45",
        purpose: "Builds sustained power just under your threshold.",
        targets: "warm-up 10m 45-65%; 3x (6m 88-94%, 3m 50%); cool-down 8m 45%",
        safetyGuardrail: null,
      },
      {
        name: "hard 20",
        purpose: "Builds your aerobic base.",
        targets: "warm-up 5m 45-65%; 11m 56-75%; cool-down 4m 45%",
        safetyGuardrail: null,
      },
      {
        name: "endurance 60",
        purpose: "Builds your aerobic base.",
        targets: "warm-up 10m 45-65%; 40m 56-75%; cool-down 10m 45%",
        safetyGuardrail: null,
      },
      {
        name: "long 100",
        purpose: "Builds endurance for long days.",
        targets: "warm-up 10m 45-65%; 80m 56-75%; cool-down 10m 45%",
        safetyGuardrail: null,
      },
      {
        name: "easy 30",
        purpose: "Lets you recover while keeping your legs moving.",
        targets: "warm-up 5m 45-54%; 25m 45-54%",
        safetyGuardrail: null,
      },
      {
        name: "easy 10",
        purpose: "Lets you recover while keeping your legs moving.",
        targets: "10m 45-54%",
        safetyGuardrail: null,
      },
      { name: "event 60", purpose: null, targets: null, safetyGuardrail: null },
    ]);
    expect(plan.todayWorkout?.targets).toBe("warm-up 10m 45-65%; 40m 56-75%; cool-down 10m 45%");
    expect(JSON.stringify(plan.workouts)).not.toMatch(/210|FTP of/);
  });

  it("tells the coach what the FTP test is for and writes its all-out step without a %", async () => {
    await seed([chatRow(19980105, "ftp-test", 60)]);
    const plan = await read();
    expect(plan.workouts.map(({ purpose, targets }) => ({ purpose, targets }))).toEqual([
      {
        purpose:
          "Sets your FTP: the coach proposes 95% of your best 20 minutes, and you confirm it.",
        targets:
          "warm-up 14m ramp 45-65%; 2x (1m 110%, 2m 50%); 5m 50%; 20m all out; cool-down 15m 45%",
      },
    ]);
  });

  it("keeps today's mapping for a legacy row and for content it cannot read", async () => {
    await seed([
      row(19980105, "Legacy endurance", {
        workoutType: "endurance",
        ftpWatts: 250,
        powerWatts: [140, 188],
        description: "Build aerobic durability",
      }),
      row(19980106, "Unknown content", {
        content: { version: 2, steps: [] },
        targets: "3 × 8 min",
        purpose: "Sustainable power",
      }),
    ]);
    const plan = await read();
    expect(plan.workouts.map(({ purpose, targets }) => ({ purpose, targets }))).toEqual([
      { purpose: "Build aerobic durability", targets: null },
      { purpose: "Sustainable power", targets: "3 × 8 min" },
    ]);
  });

  it("leaves out steps longer than the read can hold and still reads the Plan", async () => {
    const step: PlanWorkoutStep = {
      part: "interval",
      seconds: 86_399,
      target: { kind: "ramp", from: 200, to: 200 },
    };
    const longest: PlanWorkoutContent = {
      version: 1,
      zone: "sweet-spot",
      load: 2_000,
      why: "sustained-power",
      blocks: Array.from({ length: 40 }, (): PlanWorkoutBlock => ({
        kind: "repeat",
        times: 20,
        steps: [step, step],
      })),
    };
    await seed([row(19980107, "Longest", { content: longest })]);
    expect((await read()).todayWorkout).toMatchObject({
      purpose: "Builds sustained power just under your threshold.",
      targets: null,
    });
  });

  it("keeps each workout's content for the Chat card's step rows", async () => {
    await seed([chatRow(19980107, "hard", 45), chatRow(19980108, "event", 60)]);
    const plan = await read();
    expect(plan.workouts.map((workout) => workout.content)).toEqual([
      workoutContent("hard", 45),
      undefined,
    ]);
    expect(plan.todayWorkout?.content).toEqual(workoutContent("hard", 45));
  });

  it("tells the coach whether the store's own athlete has an FTP behind the % targets", async () => {
    await seed([chatRow(19980107, "endurance", 60)]);
    expect((await read()).ftpKnown).toBe(false);
    expect((await read()).ftpWatts).toBeNull();
    await landIcuRideSettings(store, {
      id: 77,
      ftp: 210,
      indoorFtp: 200,
      updated: "1998-01-02T08:00:00.000+00:00",
    });
    expect((await read()).ftpKnown).toBe(true);
    expect((await read()).ftpWatts).toBe(210);
    await landIcuRideSettings(store, {
      id: 78,
      ftp: null,
      indoorFtp: null,
      updated: "1998-01-02T09:00:00.000+00:00",
      athleteId: "i1999",
    });
    await store.run("INSERT INTO store_owner (singleton, account_fingerprint) VALUES (1, ?)", [
      storeOwnerFingerprint("i1999"),
    ]);
    expect((await read()).ftpKnown).toBe(false);
    expect((await read()).ftpWatts).toBeNull();
  });

  it("words each why as the card's English does", async () => {
    const catalog = z
      .object({
        plan: z.object({
          calendar: z.object({
            workout: z.object({ why: z.record(z.string(), z.string()) }),
          }),
        }),
      })
      .parse(
        JSON.parse(await readFile(new URL("../../i18n/catalogs/en.json", import.meta.url), "utf8")),
      );
    const card = catalog.plan.calendar.workout.why;
    const camel = (why: string) =>
      why.replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase());
    const whys = PlanWorkoutContentSchema.shape.why.options;
    expect(Object.keys(card).sort()).toEqual(whys.map(camel).sort());
    await seed(
      whys.map((why, index) =>
        row(MONDAY + index, why, {
          content: {
            version: 1,
            zone: "endurance",
            load: 40,
            why,
            blocks: [
              {
                kind: "step",
                step: {
                  part: "main",
                  seconds: 3_600,
                  target: { kind: "range", low: 56, high: 75 },
                },
              },
            ],
          },
        }),
      ),
    );
    expect((await read()).workouts.map((workout) => workout.purpose)).toEqual(
      whys.map((why) => card[camel(why)]),
    );
  });
});
