import { createHash } from "node:crypto";
import { asSchema } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { Preparation } from "@enduragent/engine/sport";
import { cyclingWorkoutPreparation } from "../src/workout-change-set-tool.js";

const steady = (minutes: number, watts: number) => ({
  type: "steady",
  duration: { value: minutes, unit: "minutes" },
  power: { kind: "watts", value: watts },
});

const ninetyMinutes = [
  {
    type: "ramp",
    duration: { value: 10, unit: "minutes" },
    power: { kind: "watts", low: 90, high: 100 },
  },
  { type: "set", repeat: 4, interval: steady(10, 120), recovery: steady(10, 100) },
];

const addCycling = (extra: object = {}) => ({
  kind: "add-cycling",
  date: "1998-08-24",
  workout: { name: "Endurance blocks", steps: ninetyMinutes },
  ...extra,
});

const editSteps = (extra: object = {}) => ({
  kind: "edit",
  eventId: 7,
  patch: { structure: { steps: ninetyMinutes } },
  ...extra,
});

function workoutTool(options?: { readonly askedDuration: boolean }) {
  const submit = vi.fn(async (_preparation: Preparation, _options: unknown) => ({
    kind: "prepared" as const,
    changeCount: 1,
  }));
  const registration = cyclingWorkoutPreparation.createTool(submit, options);
  const schema = asSchema(registration.tool.inputSchema);
  const check = async (change: object) => {
    const input = { preparation: { kind: "complete", changes: [change] } };
    if (schema.validate === undefined) throw new Error("the tool checks no input");
    return schema.validate(input);
  };
  const prepare = async (change: object) => {
    const checked = await check(change);
    if (!checked.success) throw checked.error;
    await registration.tool.execute?.(checked.value, { toolCallId: "call", messages: [] });
    const preparation = submit.mock.lastCall?.[0];
    if (preparation?.kind !== "complete") throw new Error("the tool sent no changes");
    return preparation.changes[0];
  };
  return { registration, schema, check, prepare };
}

const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

describe("the asked duration (FR-011, C-008)", () => {
  it("the review-card tool keeps the asked duration, and the tool of the terminal and the npm bot has the same schema as before", async () => {
    const card = workoutTool({ askedDuration: true });
    expect(await card.prepare(addCycling({ askedDurationMinutes: 50 }))).toMatchObject({
      kind: "add",
      durationSeconds: 90 * 60,
      requestedDurationSeconds: 50 * 60,
    });

    const terminal = workoutTool();
    expect(digest(await terminal.schema.jsonSchema)).toBe(
      "a188071062cc8b037c66268926f5c2af64e3286027f5b79ff5b4bee3ef23164c",
    );
    expect(digest(terminal.registration.description)).toBe(
      "e91cb702b9eca010c8d276c5c6e1c18a233d469e7e5c008d2f6607f20132538f",
    );
    expect(terminal.registration.tool.description).toBe(terminal.registration.description);
    expect((await terminal.check(addCycling({ askedDurationMinutes: 50 }))).success).toBe(false);
    expect(await terminal.prepare(addCycling())).not.toHaveProperty("requestedDurationSeconds");
  });

  it("keeps the asked duration of an edit with new steps", async () => {
    const card = workoutTool({ askedDuration: true });
    expect(await card.prepare(editSteps({ askedDurationMinutes: 50 }))).toMatchObject({
      kind: "edit",
      patch: { durationSeconds: 90 * 60 },
      requestedDurationSeconds: 50 * 60,
    });
  });

  it("leaves it out when the athlete named no total time", async () => {
    const card = workoutTool({ askedDuration: true });
    expect(await card.prepare(addCycling())).not.toHaveProperty("requestedDurationSeconds");
    expect(await card.prepare(editSteps())).not.toHaveProperty("requestedDurationSeconds");
  });

  it("has no asked duration where the duration is already the asked time", async () => {
    const card = workoutTool({ askedDuration: true });
    const strength = {
      kind: "add-strength",
      date: "1998-08-24",
      name: "Gym",
      durationMinutes: 50,
      effort: "Easy",
      description: "Core",
    };
    expect((await card.check({ ...strength, askedDurationMinutes: 50 })).success).toBe(false);
    expect(await card.prepare(strength)).not.toHaveProperty("requestedDurationSeconds");
    await expect(
      card.prepare({
        kind: "edit",
        eventId: 7,
        patch: { durationSeconds: 3000 },
        askedDurationMinutes: 50,
      }),
    ).rejects.toThrow(/askedDurationMinutes/u);
  });

  it("takes new steps only as authored steps, because a card cannot show a platform document", async () => {
    const structure = { steps: [{ duration: 600, hr: { value: 70, units: "%hr" } }] };
    const change = { kind: "edit", eventId: 7, patch: { structure } };
    const card = workoutTool({ askedDuration: true });
    expect((await card.check(change)).success).toBe(false);
    expect((await card.check({ ...change, patch: {} })).success).toBe(false);
    expect(card.registration.description).not.toContain("platform");
    expect((await workoutTool().check(change)).success).toBe(true);
  });

  it("tells the Coach when to fill the field", async () => {
    const card = workoutTool({ askedDuration: true });
    expect(card.registration.description).toMatch(/names a total time/u);
    expect(JSON.stringify(await card.schema.jsonSchema)).toContain("askedDurationMinutes");
  });

  it.each([0, -5, Number.POSITIVE_INFINITY])("refuses an asked duration of %s", async (minutes) => {
    const card = workoutTool({ askedDuration: true });
    expect((await card.check(addCycling({ askedDurationMinutes: minutes }))).success).toBe(false);
  });
});
