import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import type { CustomWorkoutsParams, CustomWorkoutsResult } from "@enduragent/coach-contract";
import {
  customWorkoutLedger,
  forgetLedgers,
  type CustomWorkoutVersion,
} from "../src/custom-workouts/ledger.js";
import { createCustomWorkouts } from "../src/custom-workouts/operations.js";
import { seenOf, type CalendarEvent } from "../src/custom-workouts/read.js";

const ID = 601;
const OTHER = 602;
const forty: CustomWorkoutVersion = {
  date: "1998-03-05",
  name: "Steady",
  durationSeconds: 2_400,
  description: "- 40m",
};
const fifty: CustomWorkoutVersion = { ...forty, durationSeconds: 3_000, description: "- 50m" };
const SEEN = seenOf(forty, fifty);

type Event = CalendarEvent & Record<string, unknown>;
type Kind = "get" | "put" | "delete";

const eventOf = (id: number, version: CustomWorkoutVersion): Event => ({
  id,
  startDateLocal: `${version.date}T00:00:00`,
  category: "WORKOUT",
  type: "Ride",
  name: version.name,
  movingTime: version.durationSeconds,
  description: version.description,
  icuTrainingLoad: 41,
  workoutDoc: null,
  tags: ["cycling-coach"],
  externalId: null,
});

const versionOfEvent = (event: Event): CustomWorkoutVersion => ({
  date: event.startDateLocal.slice(0, 10),
  name: event.name ?? "",
  durationSeconds: event.movingTime ?? null,
  description: event.description?.replace(/\r\n/g, "\n") ?? null,
});

const sameVersion = (left: CustomWorkoutVersion, right: CustomWorkoutVersion) =>
  left.date === right.date &&
  left.name === right.name &&
  left.durationSeconds === right.durationSeconds &&
  (left.description ?? "").trim() === (right.description ?? "").trim();

const drain = () => new Promise<void>((resolve) => setImmediate(resolve));

const dirs: string[] = [];
const freshDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "custom-one-at-a-time-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  forgetLedgers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function slowCalendar() {
  const events = new Map<number, Event>([
    [ID, eventOf(ID, forty)],
    [OTHER, eventOf(OTHER, forty)],
  ]);
  const answered: string[] = [];
  let held: { kind: Kind; enter: () => void; released: Promise<void> } | null = null;
  let failNextPut = false;
  const wait = async (kind: Kind) => {
    if (held?.kind !== kind) return;
    const { enter, released } = held;
    held = null;
    enter();
    await released;
  };
  const client = {
    events: {
      list: async () => ({ ok: true, value: [...events.values()].map((e) => structuredClone(e)) }),
      async get(id: number) {
        const snapshot = structuredClone(events.get(id));
        await wait("get");
        answered.push(`get ${id}`);
        return snapshot === undefined
          ? { ok: false, error: { kind: "NotFound" } }
          : { ok: true, value: snapshot };
      },
      async update(id: number, input: Record<string, unknown>) {
        await wait("put");
        answered.push(`put ${id}`);
        if (failNextPut) {
          failNextPut = false;
          return { ok: false, error: { kind: "Http", status: 500 } };
        }
        const event = events.get(id);
        if (event === undefined) return { ok: false, error: { kind: "NotFound" } };
        Object.assign(event, input);
        return { ok: true, value: structuredClone(event) };
      },
      async delete(id: number) {
        await wait("delete");
        answered.push(`delete ${id}`);
        return events.delete(id)
          ? { ok: true, value: null }
          : { ok: false, error: { kind: "NotFound" } };
      },
    },
  };
  return {
    events,
    answered,
    client: client as never,
    failNextPut: () => (failNextPut = true),
    hold(kind: Kind) {
      let enter: () => void = () => undefined;
      let release: () => void = () => undefined;
      const entered = new Promise<void>((resolve) => (enter = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      held = { kind, enter, released };
      return { entered, release };
    },
  };
}

async function coach() {
  const dir = freshDir();
  const calendar = slowCalendar();
  const ledger = customWorkoutLedger(dir);
  for (const id of [ID, OTHER]) await ledger.keep({ id, externalId: null }, fifty);
  const service = createCustomWorkouts({ dataDir: dir, calendar: () => calendar.client });
  const call = (request: CustomWorkoutsParams): Promise<CustomWorkoutsResult> =>
    service.custom_workouts(request);
  const final = async (id = ID) => {
    const event = calendar.events.get(id);
    const yours = (await ledger.sentAs({ id, externalId: null }))?.version.durationSeconds;
    return { intervals: event?.movingTime ?? null, yours: yours ?? null };
  };
  return { calendar, call, final };
}

describe("Keep, Restore and Remove of one workout run one at a time", () => {
  it("a Keep pressed while a slow Restore still writes keeps nothing", async () => {
    const t = await coach();
    const put = t.calendar.hold("put");
    const restore = t.call({ action: "restore", eventId: ID, seen: SEEN });
    await put.entered;
    const keep = t.call({ action: "keep", eventId: ID, seen: SEEN });
    await drain();
    put.release();
    const [restored, kept] = await Promise.all([restore, keep]);

    expect(restored).toMatchObject({ status: "restored" });
    expect(kept).toMatchObject({
      status: "changed",
      workout: { facts: { durationSeconds: 3_000 }, changed: null },
    });
    expect(await t.final()).toEqual({ intervals: 3_000, yours: 3_000 });
  });

  it("a Restore pressed while a slow Keep still reads restores nothing", async () => {
    const t = await coach();
    const get = t.calendar.hold("get");
    const keep = t.call({ action: "keep", eventId: ID, seen: SEEN });
    await get.entered;
    const restore = t.call({ action: "restore", eventId: ID, seen: SEEN });
    await drain();
    get.release();
    const [kept, restored] = await Promise.all([keep, restore]);

    expect(kept).toMatchObject({ status: "kept" });
    expect(restored).toMatchObject({
      status: "changed",
      workout: { facts: { durationSeconds: 2_400 }, changed: null },
    });
    expect(await t.final()).toEqual({ intervals: 2_400, yours: 2_400 });
  });

  it("a Remove pressed while a slow Restore still writes waits for it", async () => {
    const t = await coach();
    const put = t.calendar.hold("put");
    const restore = t.call({ action: "restore", eventId: ID, seen: SEEN });
    await put.entered;
    const remove = t.call({ action: "remove", eventId: ID });
    await drain();
    put.release();
    const [restored, removed] = await Promise.all([restore, remove]);

    expect(restored).toMatchObject({ status: "restored" });
    expect(removed).toEqual({ status: "removed" });
    expect(t.calendar.answered).toEqual([`get ${ID}`, `put ${ID}`, `get ${ID}`, `delete ${ID}`]);
    expect(await t.final()).toEqual({ intervals: null, yours: null });
  });

  it("a Restore whose workout is deleted while its PUT is on the way answers gone", async () => {
    const t = await coach();
    const put = t.calendar.hold("put");
    const restore = t.call({ action: "restore", eventId: ID, seen: SEEN });
    await put.entered;
    t.calendar.events.delete(ID);
    put.release();

    expect(await restore).toEqual({ status: "refused", reason: "gone" });
    expect(await t.final()).toEqual({ intervals: null, yours: 3_000 });
  });

  it("a failed call does not hold up the next one", async () => {
    const t = await coach();
    t.calendar.failNextPut();
    const put = t.calendar.hold("put");
    const restore = t.call({ action: "restore", eventId: ID, seen: SEEN });
    await put.entered;
    const keep = t.call({ action: "keep", eventId: ID, seen: SEEN });
    put.release();
    const [restored, kept] = await Promise.all([restore, keep]);

    expect(restored).toEqual({ status: "refused", reason: "unreachable" });
    expect(kept).toMatchObject({ status: "kept" });
    expect(await t.final()).toEqual({ intervals: 2_400, yours: 2_400 });
    expect(await t.call({ action: "remove", eventId: ID })).toEqual({ status: "removed" });
  });

  it("another workout does not wait", async () => {
    const t = await coach();
    const put = t.calendar.hold("put");
    const restore = t.call({ action: "restore", eventId: ID, seen: SEEN });
    await put.entered;

    expect(await t.call({ action: "keep", eventId: OTHER, seen: SEEN })).toMatchObject({
      status: "kept",
    });
    put.release();
    expect(await restore).toMatchObject({ status: "restored" });
  });
});

type Ev = CalendarEvent & Record<string, unknown>;
function scheduledCalendar(gate: (label: string) => Promise<void>) {
  const events = new Map<number, Ev>();
  const client = {
    events: {
      async list() {
        await gate("list");
        return { ok: true, value: [...events.values()].map((e) => structuredClone(e)) };
      },
      async get(id: number) {
        await gate(`get ${id}`);
        const event = events.get(id);
        return event === undefined
          ? { ok: false, error: { kind: "NotFound" } }
          : { ok: true, value: structuredClone(event) };
      },
      async update(id: number, input: Record<string, unknown>) {
        await gate(`put ${id}`);
        const event = events.get(id);
        if (event === undefined) return { ok: false, error: { kind: "NotFound" } };
        Object.assign(event, input);
        return { ok: true, value: structuredClone(event) };
      },
      async delete(id: number) {
        await gate(`delete ${id}`);
        return events.delete(id)
          ? { ok: true, value: null }
          : { ok: false, error: { kind: "NotFound" } };
      },
    },
  };
  return { events, client: client as never };
}

const RUNS = Number(process.env.FV_RUNS ?? 200);

describe("fv: concurrent Keep and Restore write only the pair the athlete saw", () => {
  it("with only the athlete's presses, no PUT is over an unseen pair, and at most one applies", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.array(
          fc.oneof(
            fc.constantFrom("keep", "restore", "keep", "restore"),
            fc.constantFrom("edit", "ledger"),
          ),
          { minLength: 1, maxLength: 5 },
        ),
        async (s, acts) => {
          const dir = freshDir();
          const ledger = customWorkoutLedger(dir);
          const cal = scheduledCalendar((label) => s.schedule(Promise.resolve(), label));
          cal.events.set(ID, eventOf(ID, forty));
          await ledger.keep({ id: ID, externalId: null }, fifty);
          const service = createCustomWorkouts({ dataDir: dir, calendar: () => cal.client });
          const unseen: string[] = [];
          const client = cal.client as {
            events: { update: (id: number, input: Record<string, unknown>) => Promise<unknown> };
          };
          const update = client.events.update;
          client.events.update = async (id, input) => {
            await s.schedule(Promise.resolve(), `put-check ${id}`);
            const event = cal.events.get(id);
            const yours = (await ledger.sentAs({ id, externalId: null }))?.version ?? null;
            if (event !== undefined && !sameVersion(versionOfEvent(event), forty))
              unseen.push(`PUT over ${JSON.stringify(versionOfEvent(event))}`);
            if (yours !== null && !sameVersion(yours, fifty))
              unseen.push(`PUT while the ledger holds ${JSON.stringify(yours)}`);
            return update(id, input);
          };
          let duration = 600;
          const jobs = acts.map((act, index) => {
            if (act === "keep" || act === "restore")
              return service.custom_workouts({ action: act, eventId: ID, seen: SEEN }).then(
                (result) => `${act}#${index}:${result.status}`,
                () => `${act}#${index}:threw`,
              );
            if (act === "edit")
              return s.schedule(Promise.resolve(), `edit#${index}`).then(() => {
                const event = cal.events.get(ID);
                if (event !== undefined) event.movingTime = duration += 60;
                return `edit#${index}`;
              });
            return s
              .schedule(Promise.resolve(), `ledger#${index}`)
              .then(() =>
                ledger.keep(
                  { id: ID, externalId: null },
                  { ...fifty, durationSeconds: (duration += 60) },
                ),
              )
              .then(() => `ledger#${index}`);
          });
          const results = await s.waitFor(Promise.all(jobs));
          if (acts.some((act) => act === "edit" || act === "ledger")) return;
          expect(unseen).toEqual([]);
          const kept = results.some((result) => result.endsWith(":kept"));
          const restored = results.some((result) => result.endsWith(":restored"));
          expect({ kept, restored }).not.toEqual({ kept: true, restored: true });
          const event = cal.events.get(ID) as Ev;
          const yours = (await ledger.sentAs({ id: ID, externalId: null }))?.version;
          expect(yours !== undefined && sameVersion(versionOfEvent(event), yours)).toBe(true);
        },
      ),
      { numRuns: RUNS, seed: 777, endOnFailure: true },
    );
  }, 120_000);
});
