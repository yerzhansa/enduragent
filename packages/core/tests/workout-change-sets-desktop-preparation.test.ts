import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Preparation, PreparedChange, WorkoutPatch } from "@enduragent/engine";
import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  desktopWorkoutSet,
  ride,
  TODAY,
  type DesktopWorkoutSetHarness,
} from "./helpers/desktop-workout-set.js";

type Revision = Extract<Preparation, { kind: "revise" }>["replacements"][number]["change"];
type Sent = Partial<Parameters<DesktopWorkoutSetHarness["calendar"]["add"]>[0]>;

const FTP_STEPS = { steps: [{ duration: 600, power: { units: "%ftp", value: 51 } }] };
const OTHER_STEPS = { steps: [{ duration: 300, power: { units: "%ftp", value: 45 } }] };
const CHART = {
  steps: [
    {
      type: "steady",
      duration: { value: 15, unit: "minutes" },
      power: { kind: "percent_ftp", value: 50 },
    },
  ],
};
const CHARTED = { durationSeconds: 900, description: "Main set\n- 15m 50%" };

describe("how the Coach prepares the workout set of the desktop Chat", () => {
  let chat: DesktopWorkoutSetHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutSet();
  });
  afterEach(() => chat.remove());

  const sent = (change: Sent = {}) =>
    chat.calendar.add({
      category: "WORKOUT",
      name: "Tempo",
      startDateLocal: "1998-03-06T00:00:00",
      movingTime: 3_600,
      description: "- 60m 150w",
      icuTrainingLoad: 50,
      workoutDoc: FTP_STEPS as never,
      tags: [COACH_EVENT_TAG],
      ...change,
    });
  const editOf = (eventId: number, patch: WorkoutPatch, reviewStructure?: typeof CHART) =>
    ({
      kind: "edit",
      eventId,
      patch,
      ...(reviewStructure === undefined ? {} : { reviewStructure }),
    }) as const satisfies PreparedChange;

  async function pending() {
    const read = await chat.set().preparation.readPending({ chatId: "desktop" });
    if (read.kind !== "pending") throw new Error("No workout waits.");
    return read;
  }
  async function item(index = 0) {
    const found = (await pending()).changes[index];
    if (found === undefined) throw new Error("The set does not have this workout.");
    return found;
  }
  let revisions = 0;
  async function revise(index: number, change: Revision, outcome: "commit" | "abandon" = "commit") {
    const [{ reference }, { id }] = [await pending(), await item(index)];
    const turnId = `turn-revise-${++revisions}`;
    const result = await chat.prepare(
      { kind: "revise", base: reference, replacements: [{ id, change }] },
      turnId,
    );
    await chat.settle(turnId, outcome);
    return result;
  }
  async function refusesAndKeepsTheCard(preparation: Preparation) {
    const [seen, before] = [chat.view(), await pending()];
    expect(await chat.prepare(preparation, "turn-refused")).toMatchObject({ kind: "refused" });
    await chat.settle("turn-refused", "abandon");
    expect(chat.view()).toEqual(seen);
    expect(await pending()).toEqual(before);
  }

  describe("a change of one workout", () => {
    it("leaves the other seven as they are, and all eight keep their external ids", async () => {
      const days = ["03", "04", "05", "06", "07", "08", "09", "10"];
      await chat.commit(
        days.map((day) => ride({ date: `1998-03-${day}`, durationSeconds: 600, trainingLoad: 8 })),
      );
      const before = await pending();
      const thursday = before.changes[3];
      if (thursday?.change.kind !== "add") throw new Error("Thursday is missing.");
      expect(await revise(3, { ...thursday.change, durationSeconds: 300 })).toEqual({
        kind: "prepared",
        changeCount: 8,
      });
      const after = await pending();
      expect(after.reference.revision).toBeGreaterThan(before.reference.revision);
      expect(after.changes).toEqual(
        before.changes.map((change) =>
          change === thursday
            ? { ...change, change: { ...thursday.change, durationSeconds: 300 } }
            : change,
        ),
      );
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried.map(({ input }) => input?.movingTime)).toEqual([
        600, 600, 600, 300, 600, 600, 600, 600,
      ]);
      expect(chat.calendar.tried.map(({ input }) => input?.icuTrainingLoad)).toEqual(
        Array(8).fill(8),
      );
      expect(chat.calendar.tried.map(({ input }) => input?.externalId)).toEqual(
        before.changes.map(({ id }) => `cycling-coach:batch:${id}`),
      );
    });

    it.each([
      [{ name: "Revised" }, 75],
      [{ name: "Revised", trainingLoad: 0 }, 0],
      [{ name: "Revised", trainingLoad: undefined }, 75],
    ] as const)("keeps the fields that it does not name: %j", async (patch, trainingLoad) => {
      const { id: eventId } = sent();
      await chat.commit([
        ride(),
        editOf(eventId, { name: "Planned", trainingLoad: 75, durationSeconds: 4_500 }),
      ]);
      const untouched = await item(0);
      await revise(1, editOf(eventId, patch));
      const merged = { name: "Revised", trainingLoad, durationSeconds: 4_500 };
      expect(await item(0)).toEqual(untouched);
      expect(await item(1)).toMatchObject({ change: { patch: merged }, desired: merged });
      await chat.press("send");
      expect(chat.calendar.tried[1]).toMatchObject({
        kind: "update",
        input: { name: "Revised", movingTime: 4_500, icuTrainingLoad: trainingLoad },
      });
    });

    it.each([
      ["repeats a field that is already planned", { name: "Planned" }],
      ["repeats a field of the calendar", { name: "Planned", durationSeconds: 3_600 }],
    ])("is refused when it only %s", async (_what, patch) => {
      const { id: eventId } = sent();
      await chat.commit([editOf(eventId, { name: "Planned", trainingLoad: 75 })]);
      const [{ reference }, { id }] = [await pending(), await item()];
      await refusesAndKeepsTheCard({
        kind: "revise",
        base: reference,
        replacements: [{ id, change: editOf(eventId, patch) }],
      });
      expect(await item()).toMatchObject({ change: { patch: { trainingLoad: 75 } } });
    });

    it.each([
      "another revision",
      "another set",
      "an unknown workout",
      "the same workout twice",
      "another action",
      "another sport",
      "no change",
      "a wrong value",
    ] as const)("is refused, and the card stays, with %s", async (what) => {
      await chat.commit([ride()]);
      const { reference } = await pending();
      const { id } = await item();
      const renamed: { id: string; change: Revision } = { id, change: ride({ name: "Other" }) };
      const replacements = {
        "another revision": [renamed],
        "another set": [renamed],
        "an unknown workout": [{ ...renamed, id: "unknown" }],
        "the same workout twice": [renamed, renamed],
        "another action": [{ id, change: { kind: "delete" as const, eventId: 900 } }],
        "another sport": [
          { id, change: { ...ride({ name: "Other" }), sport: "strength" as const } },
        ],
        "no change": [{ id, change: ride() }],
        "a wrong value": [{ id, change: ride({ durationSeconds: -1 }) }],
      }[what];
      await refusesAndKeepsTheCard({
        kind: "revise",
        base: {
          setId: what === "another set" ? "another-set" : reference.setId,
          revision: reference.revision + (what === "another revision" ? 1 : 0),
        },
        replacements,
      });
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried.map(({ input }) => input?.name)).toEqual([ride().name]);
    });

    it.each([
      ["move to another workout of the calendar", "edit"],
      ["become a deletion", "delete"],
    ] as const)("cannot %s, and a new set can", async (_what, kind) => {
      const [first, second] = [sent(), sent({ name: "Recovery" })];
      await chat.commit([editOf(first.id, { name: "New" })]);
      const [{ reference }, { id }] = [await pending(), await item()];
      const change =
        kind === "edit"
          ? editOf(second.id, { name: "Another target" })
          : { kind, eventId: first.id };
      await refusesAndKeepsTheCard({
        kind: "revise",
        base: reference,
        replacements: [{ id, change }],
      });
      expect(
        await chat.prepare({ kind: "replace", base: reference, changes: [change] }, "turn-replace"),
      ).toEqual({ kind: "prepared", changeCount: 1 });
    });

    it.each(["abandoned", "cut off by a restart"] as const)(
      "gives the old card back when it is %s",
      async (ending) => {
        await chat.commit([ride(), ride({ name: "Second" })]);
        const [seen, before] = [chat.view(), await pending()];
        const change = ride({ name: "Revised" });
        if (ending === "abandoned") await revise(0, change, "abandon");
        else {
          const { id } = await item();
          await chat.prepare(
            { kind: "revise", base: before.reference, replacements: [{ id, change }] },
            "turn-cut-off",
          );
          await chat.restart();
        }
        expect(chat.view()).toEqual(seen);
        expect(await pending()).toEqual(before);
        expect(await chat.press("send")).toBe("decided");
        expect(chat.calendar.tried.map(({ input }) => input?.name)).toEqual([
          ride().name,
          "Second",
        ]);
      },
    );
  });

  describe("a second set while a card waits", () => {
    it("needs an explicit replacement", async () => {
      await chat.commit([ride()]);
      await refusesAndKeepsTheCard({ kind: "complete", changes: [ride({ trainingLoad: 4 })] });
    });

    it("that could not be prepared changes nothing, also after a restart", async () => {
      await chat.commit([ride()]);
      const before = await pending();
      await refusesAndKeepsTheCard({ kind: "incomplete", reason: "It cannot be prepared." });
      await chat.restart();
      expect(await pending()).toEqual(before);
    });

    it("is refused when it names the version from before the calendar changed", async () => {
      const event = sent();
      await chat.commit([editOf(event.id, { name: "New" })]);
      const { reference } = await pending();
      chat.calendar.edit(event.id, { movingTime: 5_400 });
      expect(await chat.press("send")).toMatchObject({ note: "changed" });
      expect(await item()).toMatchObject({ desired: { name: "New", durationSeconds: 5_400 } });
      await refusesAndKeepsTheCard({ kind: "replace", base: reference, changes: [ride()] });
      expect(chat.calendar.tried).toEqual([]);
    });
  });

  describe("one turn", () => {
    const complete = { kind: "complete", changes: [ride()] } as const;

    it("that prepares twice makes no card, and cannot prepare again", async () => {
      expect(await chat.prepare(complete, "turn-1")).toEqual({ kind: "prepared", changeCount: 1 });
      expect(await chat.prepare(complete, "turn-1")).toMatchObject({ kind: "incomplete" });
      await chat.settle("turn-1", "commit");
      expect(chat.set().read()).toBeNull();
      expect(await chat.prepare(complete, "turn-1")).toMatchObject({ kind: "refused" });
    });

    it("is settled only by itself", async () => {
      await chat.prepare(complete, "turn-1");
      await chat.settle("turn-2", "commit");
      expect(chat.set().read()).toBeNull();
      await chat.settle("turn-1", "commit");
      expect(chat.view().changes).toHaveLength(1);
    });

    it("that prepares twice gives back the card that waited", async () => {
      const seen = await chat.commit([ride()]);
      const { reference } = await pending();
      const replace = {
        kind: "replace",
        base: reference,
        changes: [ride({ name: "Other" })],
      } as const;
      await chat.prepare(replace, "turn-2");
      expect(await chat.prepare(replace, "turn-2")).toMatchObject({ kind: "incomplete" });
      await chat.settle("turn-2", "commit");
      expect(chat.view()).toEqual(seen);
    });

    it.each(["abandoned", "cut off by a restart"] as const)(
      "that is %s leaves no card, and its late commit does nothing",
      async (ending) => {
        await chat.prepare(complete, "turn-1");
        if (ending === "abandoned") await chat.settle("turn-1", "abandon");
        else await chat.restart();
        expect(chat.set().read()).toBeNull();
        await chat.settle("turn-1", "commit");
        expect(chat.set().read()).toBeNull();
        expect(await chat.set().preparation.readPending({ chatId: "desktop" })).toEqual({
          kind: "none",
        });
        expect(chat.calendar.tried).toEqual([]);
      },
    );
  });

  it("a new set takes no sent workouts from a set that was given up", async () => {
    const old = await chat.commit([ride(), ride({ name: "Second" })]);
    const folder = join(chat.dataDir, "workout-change-sets", "desktop");
    const [file = ""] = (await readdir(folder)).filter((name) => name.endsWith(".json"));
    const record = JSON.parse(await readFile(join(folder, file), "utf8"));
    const [change] = record.state.pending;
    const finished = [{ kind: "confirmed-write", change, eventId: 1 }];
    const state = { kind: "abandoned", finished, delivery: null };
    await writeFile(join(folder, file), JSON.stringify({ ...record, state }));
    await chat.restart();
    const fresh = await chat.commit([ride({ name: "Fresh" })]);
    expect(fresh.setId).not.toBe(old.setId);
    expect(await pending()).toMatchObject({ completedCount: 0, changes: [{}] });
  });

  it("what waits reads the same after a restart, and names no account or external id", async () => {
    const [edited, deleted] = [sent(), sent({ name: "Recovery" })];
    await chat.commit([
      ride(),
      editOf(edited.id, { name: "New" }),
      { kind: "delete", eventId: deleted.id },
    ]);
    const before = await pending();
    expect(before.changes).toMatchObject([
      { change: ride() },
      { reviewed: { name: "Tempo", date: "1998-03-06" }, desired: { name: "New" } },
      { reviewed: { name: "Recovery" } },
    ]);
    expect(JSON.stringify(before)).not.toMatch(/token|recoveryIdentity|i1001/u);
    await chat.restart();
    expect(await pending()).toEqual(before);
    expect(await revise(0, ride({ name: "Short" }))).toMatchObject({ kind: "prepared" });
    expect((await pending()).changes.slice(1)).toEqual(before.changes.slice(1));
  });

  it("has no limit on the number of workouts in a set", async () => {
    const rides = Array.from({ length: 80 }, (_, index) => ride({ name: `Ride ${index}` }));
    expect((await chat.commit(rides)).changes.map(({ change }) => change)).toMatchObject(
      rides.map((prepared) => ({ kind: "add", prepared })),
    );
  });

  it("a set of every kind writes each workout once, in the order of the card", async () => {
    const [edited, deleted, other] = [
      sent({ startDateLocal: `${TODAY}T00:00:00` }),
      sent(),
      sent({ name: "Not the Coach's", tags: [] }),
    ];
    const rides = Array.from({ length: 10 }, (_, index) => ride({ name: `Ride ${index}` }));
    await chat.commit([
      ...rides,
      { ...ride({ name: "Strength" }), sport: "strength" },
      editOf(edited.id, { durationSeconds: 4_500 }),
      { kind: "delete", eventId: deleted.id },
    ]);
    expect(chat.calendar.tried).toEqual([]);
    expect(await chat.press("send")).toBe("decided");
    expect(chat.calendar.tried.map(({ kind, input }) => [kind, input?.name])).toEqual([
      ...rides.map(({ name }) => ["create", name]),
      ["create", "Strength"],
      ["update", undefined],
      ["delete", undefined],
    ]);
    expect(chat.calendar.tried[0]?.input).toMatchObject({
      name: "Ride 0",
      movingTime: 3_000,
      category: "WORKOUT",
      type: "Ride",
      startDateLocal: "1998-03-05T00:00:00",
    });
    expect(chat.calendar.tried[rides.length]?.input).toMatchObject({ type: "WeightTraining" });
    const left = new Map(chat.calendar.events().map((event) => [event.id, event]));
    expect(left.get(edited.id)?.movingTime).toBe(4_500);
    expect(left.has(deleted.id)).toBe(false);
    expect(left.get(other.id)).toEqual(other);
  });

  describe("is refused, with no card", () => {
    const refuses = async (changes: readonly PreparedChange[]) => {
      expect(await chat.prepare({ kind: "complete", changes }, "turn-1")).toMatchObject({
        kind: "refused",
      });
      expect(chat.set().read()).toBeNull();
    };

    it("a new workout on a day that passed or does not exist", async () => {
      await refuses([ride({ date: "1998-03-02" })]);
      await refuses([ride({ date: "1998-02-30" })]);
    });

    it("a move to a day that passed", async () => {
      await refuses([editOf(sent().id, { date: "1998-03-02" })]);
    });

    it("two actions for one workout", async () => {
      const { id: eventId } = sent();
      await refuses([editOf(eventId, { name: "New" }), { kind: "delete", eventId }]);
    });

    it.each<[string, Sent]>([
      ["that is not the Coach's", { tags: [] }],
      ["that is a note", { category: "NOTE" }],
      ["whose day passed", { startDateLocal: "1998-03-02T00:00:00" }],
    ])("a change or a deletion of a workout %s", async (_which, is) => {
      const { id: eventId } = sent(is);
      await refuses([ride(), editOf(eventId, { name: "New" })]);
      await refuses([ride(), { kind: "delete", eventId }]);
    });
  });

  describe("the steps of a changed workout", () => {
    it.each([
      ["go when only the text changes", { description: "New text" }, null],
      ["stay when only the line endings change", { description: "Old\ntext" }, FTP_STEPS],
      [
        "are the new ones when both change",
        { description: "New text", structure: OTHER_STEPS },
        OTHER_STEPS,
      ],
    ])("%s", async (_what, patch, structure) => {
      const event = sent({ description: "Old\r\ntext" });
      await chat.commit([editOf(event.id, patch)]);
      expect(await item()).toMatchObject({
        reviewed: { description: "Old\ntext", structure: FTP_STEPS },
        desired: { description: patch.description, structure },
      });
    });

    it("another order of the same fields is no change", async () => {
      const event = sent({ description: "A\r\nB", workoutDoc: { a: 1, b: 2 } as never });
      await chat.commit([{ kind: "delete", eventId: event.id }]);
      chat.calendar.edit(event.id, {
        description: "A\nB",
        workoutDoc: { b: 2, a: 1 } as never,
        color: "red",
      });
      expect(await chat.press("send")).toBe("decided");
    });
  });

  describe("the chart of a prepared workout", () => {
    it("stays with a new workout through a restart and a change of another one, and is not sent", async () => {
      await chat.commit([ride({ reviewStructure: CHART }), ride({ name: "Second" })]);
      await chat.restart();
      const charted = await item(0);
      expect(charted).toMatchObject({ change: { reviewStructure: CHART } });
      await revise(1, ride({ name: "Revised" }));
      expect(await item(0)).toEqual(charted);
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
      for (const { input } of chat.calendar.tried) expect(input).not.toHaveProperty("workoutDoc");
    });

    it("takes the place of the steps that the Coach sent before", async () => {
      const { id } = sent();
      await chat.commit([editOf(id, { structure: CHART })]);
      await revise(0, editOf(id, CHARTED, CHART));
      const normalized = await item();
      expect(normalized).toMatchObject({
        change: { patch: CHARTED, reviewStructure: CHART },
        desired: { ...CHARTED, structure: null },
      });
      expect(normalized.change).not.toHaveProperty("patch.structure");
      await revise(0, editOf(id, { name: "Renamed" }));
      await chat.restart();
      expect(await item()).toMatchObject({
        change: { patch: { name: "Renamed", ...CHARTED }, reviewStructure: CHART },
      });
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried.map(({ input }) => input)).toEqual([
        { name: "Renamed", movingTime: 900, description: CHARTED.description },
      ]);
    });

    it.each([
      ["a new name, day and load", { name: "Other", date: "1998-03-07", trainingLoad: 45 }, true],
      ["a new name with the same content", { name: "Other", ...CHARTED }, true],
      ["another text", { description: "By hand" }, false],
      ["another duration", { durationSeconds: 1_200 }, false],
      ["other steps", { structure: OTHER_STEPS }, false],
    ])("after %s, is kept: %#", async (_what, patch, isKept) => {
      const { id } = sent();
      await chat.commit([editOf(id, CHARTED, CHART)]);
      expect(await revise(0, editOf(id, patch))).toMatchObject({ kind: "prepared" });
      const { change } = await item();
      if (isKept) expect(change).toMatchObject({ reviewStructure: CHART });
      else expect(change).not.toHaveProperty("reviewStructure");
    });
  });
});
