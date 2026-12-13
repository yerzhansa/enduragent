import type {
  LifeHappenedTap,
  PlanCalendarRpcParams,
  PlanChangeIntent,
} from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { RIDE_FILE_SUMMARY } from "./helpers/intervals-activity-record.js";
import { chatPlan, withoutCalendarConfirms } from "../src/desktop-chat/plan.js";
import { lifeHappenedToday } from "../src/life-happened-today.js";
import { choose, harness } from "./helpers/calendar-drain-harness.js";

type Harness = Awaited<ReturnType<typeof harness>>;

const TODAY = 19980902;
const KEEP_EASY = { start: "1998-09-03", end: "1998-09-09" };
const START = "1998-09-02";

async function version(test: Harness, planId: string): Promise<number> {
  const plan = await test.store.get("SELECT version FROM planning_plan WHERE plan_id=?", [planId]);
  return z.number().parse(plan?.version);
}

async function read(test: Harness) {
  const result = await test.calendarOperations["plan.calendar"]({
    action: "read",
    startDateKey: 19980831,
    endDateKey: 19980927,
  });
  if (result.status !== "calendar" || result.plan === null) throw new Error("Expected a Plan");
  return result.plan;
}

async function sentOn(test: Harness, planId: string, dateKey: number) {
  const event = test.calendar.events.find((entry) => entry.dateKey === dateKey);
  const row = (await test.plans.readWorkouts(planId)).find((entry) => entry.dateKey === dateKey);
  if (event === undefined || row === undefined)
    throw new Error(`Expected ${dateKey}'s workout sent`);
  const workoutId = z.object({ id: z.string() }).loose().parse(JSON.parse(row.structureJson)).id;
  return { planId, event, planWorkoutId: row.id, workoutId };
}

async function sentToday(test: Harness) {
  const { planId } = await test.activate("fixed", START);
  await test.approve(planId);
  await test.drain.kick();
  const sent = await sentOn(test, planId, TODAY);
  test.calendar.creates.length = 0;
  return sent;
}

async function tap(
  test: Harness,
  sent: { readonly planId: string; readonly workoutId: string },
  option: LifeHappenedTap,
) {
  const request: PlanCalendarRpcParams = {
    action: "life-happened",
    planId: sent.planId,
    expectedVersion: await version(test, sent.planId),
    workoutId: sent.workoutId,
    option,
  };
  return test.calendarOperations["plan.calendar"](request);
}

function writes(test: Harness) {
  return {
    creates: test.calendar.creates.map((entry) => entry.dateKey),
    updates: test.calendar.updates.map((entry) => entry.eventId),
    deletes: [...test.calendar.deletes],
  };
}

async function todayRows(test: Harness, planId: string) {
  return (await test.plans.readWorkouts(planId)).filter((row) => row.dateKey === TODAY);
}

async function changeOf(test: Harness, planId: string, intent: PlanChangeIntent) {
  const result = await test.changes["plan_change.preview"]({
    commandId: `preview-${intent.kind}-${await version(test, planId)}`,
    planId,
    expectedVersion: await version(test, planId),
    intent,
  });
  if (result.status !== "previewed") return result;
  return test.changes["plan_change.apply"]({
    commandId: `apply-${result.change.changeId}`,
    planId,
    changeId: result.change.changeId,
    expectedVersion: await version(test, planId),
    decision: "apply",
  });
}

async function listed(test: Harness) {
  return (await test.listWithEveryChange()).changes;
}

async function pendingKinds(test: Harness) {
  return (await listed(test))
    .filter((change) => change.status === "pending")
    .map((change) => change.intent.kind);
}

async function propose(test: Harness, planId: string, intent: PlanChangeIntent) {
  const result = await test.changes["plan_change.preview"]({
    commandId: `main-chat-${intent.kind}-${await version(test, planId)}`,
    planId,
    expectedVersion: await version(test, planId),
    intent,
  });
  if (result.status !== "previewed") throw new Error(`Expected a ${intent.kind} preview`);
  return result.change;
}

async function notNow(test: Harness, planId: string, changeId: string) {
  return test.changes["plan_change.apply"]({
    commandId: `not-now-${changeId}`,
    planId,
    changeId,
    expectedVersion: await version(test, planId),
    decision: "cancel",
  });
}

function aroundNextTransaction(
  test: Harness,
  hooks: { readonly before?: () => Promise<unknown>; readonly after?: () => Promise<unknown> },
) {
  const original = test.store.transaction.bind(test.store);
  let armed = true;
  test.store.transaction = async <T>(work: () => Promise<T>): Promise<T> => {
    if (!armed) return original(work);
    armed = false;
    await hooks.before?.();
    const result = await original(work);
    await hooks.after?.();
    return result;
  };
}

const WEEKLY = { kind: "weekly-duration", hours: 4 } as const;
const NO_HARD_WEDNESDAY = { kind: "hard-weekday", day: 3 } as const;

async function rideToday(test: Harness) {
  const start = Date.parse("1998-09-02T07:00:00Z") / 1000;
  const key = "c".repeat(64);
  await test.store.run(
    "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 3600, NULL, ?)",
    [key, start, key],
  );
  await test.store.run(
    `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
      local_date_key, moving_s, distance_m, is_transition, summary_json)
     VALUES (?, ?, 0, 'cycling', 'road', ?, 3600, ?, 1800, 15000, 0, ?)`,
    [key, key, start, TODAY, RIDE_FILE_SUMMARY],
  );
}

describe("Life happened on today's workout", () => {
  it("offers the three options on today's planned ride and nothing on a rest day", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    const plan = await read(test);
    expect(plan.lifeHappened).toEqual({
      dateKey: TODAY,
      workoutId: sent.workoutId,
      planWorkoutId: sent.planWorkoutId,
      original: { name: "Controlled effort", durationS: 5100, kind: "hard" },
      options: ["only-45-min", "cant-ride", "tired-or-sick"],
      applied: null,
      confirm: false,
      pendingChangeId: null,
    });
    expect(plan.keepingEasy).toBeNull();
    test.advanceDay();
    expect((await read(test)).lifeHappened).toBeNull();
    expect(await tap(test, sent, "cant-ride")).toEqual({
      status: "refused",
      reason: "life-happened-unavailable",
    });
  });

  it("shortens today's ride to 45 min in one step and writes only today's event once", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    const before = await version(test, sent.planId);
    const result = await tap(test, sent, "only-45-min");
    expect(result).toMatchObject({ status: "life-happened-applied", version: before + 1 });
    await test.drain.kick();
    expect(writes(test)).toEqual({ creates: [], updates: [sent.event.id], deletes: [] });
    expect(test.calendar.updates[0]).toMatchObject({ durationS: 2700 });
    const plan = await read(test);
    expect(plan.lifeHappened?.applied).toMatchObject({
      option: "only-45-min",
      now: { kind: "ride", name: "Controlled effort", durationS: 2700 },
      intervals: "written",
      undo: true,
      keepEasyOffer: null,
    });
    expect(plan.lifeHappened?.options).toEqual(["cant-ride", "tired-or-sick"]);
    expect(plan.wasPlanned).toEqual([
      {
        dateKey: TODAY,
        planWorkoutId: sent.planWorkoutId,
        name: "Controlled effort",
        durationS: 5100,
      },
    ]);
  });

  it("puts the original ride back on Undo with one more write", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "only-45-min");
    await test.drain.kick();
    expect(await tap(test, sent, "undo")).toMatchObject({ status: "life-happened-applied" });
    await test.drain.kick();
    expect(writes(test).updates).toEqual([sent.event.id, sent.event.id]);
    expect(test.calendar.updates[1]).toMatchObject({ durationS: 5100 });
    const plan = await read(test);
    expect(plan.lifeHappened).toMatchObject({
      applied: null,
      options: ["only-45-min", "cant-ride", "tired-or-sick"],
    });
    expect(plan.wasPlanned).toEqual([]);
    expect((await listed(test)).flatMap((change) => change.receipt ?? [])).toEqual([
      { kind: "life-happened", date: "1998-09-02", result: { kind: "ride", minutes: 45 } },
      { kind: "life-happened-undone", date: "1998-09-02" },
    ]);
  });

  it("keeps today's own sets at 45 min and Undo restores the stored workout exactly", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    const stored = async () =>
      (await todayRows(test, sent.planId)).map((row) => JSON.parse(row.structureJson));
    const shape = (workout: unknown) =>
      z
        .object({
          minutes: z.number(),
          content: z.object({
            blocks: z.array(
              z.union([
                z.object({ kind: z.literal("step"), step: z.object({ part: z.string() }) }),
                z.object({ kind: z.literal("repeat"), times: z.number() }),
              ]),
            ),
          }),
        })
        .parse(workout);
    const outline = (workout: unknown) =>
      shape(workout).content.blocks.map((block) =>
        block.kind === "step" ? block.step.part : `${block.times}x`,
      );
    const [original] = await stored();
    expect(outline(original)).toEqual(["warm-up", "3x", "cool-down"]);
    await tap(test, sent, "only-45-min");
    const [short] = await stored();
    expect(shape(short).minutes).toBe(45);
    expect(outline(short)).toEqual(outline(original));
    await tap(test, sent, "undo");
    expect(JSON.stringify(await stored())).toBe(JSON.stringify([original]));
  });

  it("makes today a rest day in a Fixed Plan and moves nothing to later days", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    const later = (await test.plans.readWorkouts(sent.planId)).filter((row) => row.dateKey > TODAY);
    expect(await tap(test, sent, "cant-ride")).toMatchObject({
      status: "life-happened-applied",
    });
    await test.drain.kick();
    expect(writes(test)).toEqual({ creates: [], updates: [], deletes: [sent.event.id] });
    expect(await todayRows(test, sent.planId)).toEqual([]);
    expect(
      (await test.plans.readWorkouts(sent.planId)).filter((row) => row.dateKey > TODAY),
    ).toEqual(later);
    const plan = await read(test);
    expect(plan.lifeHappened).toMatchObject({
      planWorkoutId: null,
      original: { name: "Controlled effort", durationS: 5100 },
      applied: { option: "cant-ride", now: { kind: "rest" }, undo: true, keepEasyOffer: null },
      options: ["only-45-min", "tired-or-sick"],
    });
  });

  it("lets a later option replace an earlier one and Undo restore the original", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "only-45-min");
    await tap(test, sent, "tired-or-sick");
    expect(await todayRows(test, sent.planId)).toEqual([]);
    expect((await read(test)).lifeHappened?.applied).toMatchObject({
      option: "tired-or-sick",
      now: { kind: "rest" },
      keepEasyOffer: { startDateKey: 19980903, endDateKey: 19980909 },
    });
    await tap(test, sent, "undo");
    expect((await todayRows(test, sent.planId)).map((row) => [row.name, row.durationS])).toEqual([
      ["Controlled effort", 5100],
    ]);
  });

  it("restores the original on Undo after an unrelated Plan Change", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "only-45-min");
    const other = (await test.plans.readWorkouts(sent.planId)).find(
      (row) => row.dateKey === 19980904,
    );
    if (other === undefined) throw new Error("Expected Friday's workout");
    await (
      await test.previewWorkoutChange(sent.planId, other.id, { name: "Coach rename" })
    )();
    expect(await tap(test, sent, "undo")).toMatchObject({ status: "life-happened-applied" });
    expect((await todayRows(test, sent.planId)).map((row) => row.durationS)).toEqual([5100]);
  });

  it("sends today's ride back to this week's pool in a Flexible Plan and Undo brings it back", async () => {
    const test = await harness();
    const { planId } = await test.activate("flexible", START);
    await test.approve(planId);
    const choice = (await test.listWithEveryChange()).active?.todayChoice?.eligible[0];
    if (choice === undefined) throw new Error("Expected a pool workout to choose");
    expect(
      await changeOf(test, planId, { kind: "choose-workout", workoutId: choice.workoutId }),
    ).toMatchObject({ status: "applied" });
    await test.drain.kick();
    const event = test.calendar.events.find((entry) => entry.dateKey === TODAY);
    if (event === undefined) throw new Error("Expected today's chosen workout sent");
    const sent = { planId, workoutId: choice.workoutId };
    expect(await tap(test, sent, "cant-ride")).toMatchObject({
      status: "life-happened-applied",
    });
    await test.drain.kick();
    expect(await todayRows(test, planId)).toEqual([]);
    expect(test.calendar.deletes).toEqual([event.id]);
    expect((await read(test)).lifeHappened?.applied?.now).toEqual({ kind: "pool" });
    expect(
      (await test.listWithEveryChange()).active?.todayChoice?.eligible.map(
        (entry) => entry.workoutId,
      ),
    ).toContain(choice.workoutId);
    expect(await tap(test, sent, "undo")).toMatchObject({ status: "life-happened-applied" });
    expect((await todayRows(test, planId)).map((row) => row.name)).toEqual([choice.name]);
  });

  it("ends Life happened for today once another pool workout is chosen for today after a tap", async () => {
    const test = await harness();
    const { planId } = await test.activate("flexible", START);
    await test.approve(planId);
    const eligible = async () =>
      (await test.listWithEveryChange()).active?.todayChoice?.eligible ?? [];
    const [first] = await eligible();
    if (first === undefined) throw new Error("Expected a pool workout to choose");
    await changeOf(test, planId, { kind: "choose-workout", workoutId: first.workoutId });
    const sent = { planId, workoutId: first.workoutId };
    expect(await tap(test, sent, "cant-ride")).toMatchObject({
      status: "life-happened-applied",
    });
    const second = (await eligible()).find((entry) => entry.workoutId !== first.workoutId);
    if (second === undefined) throw new Error("Expected another pool workout");
    expect(
      await changeOf(test, planId, { kind: "choose-workout", workoutId: second.workoutId }),
    ).toMatchObject({ status: "applied" });
    expect(await tap(test, sent, "undo")).toEqual({
      status: "refused",
      reason: "life-happened-unavailable",
    });
    expect((await todayRows(test, planId)).map((row) => row.name)).toEqual([second.name]);
    expect((await read(test)).lifeHappened).toBeNull();
  });

  it("refuses a workout that is not today's Plan workout", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    expect(await tap(test, { ...sent, workoutId: "added-in-intervals" }, "cant-ride")).toEqual({
      status: "refused",
      reason: "life-happened-unavailable",
    });
    expect(await tap(test, sent, "undo")).toEqual({
      status: "refused",
      reason: "life-happened-unavailable",
    });
  });

  it("ends Life happened for today once a ride for today syncs after a tap", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "only-45-min");
    await rideToday(test);
    expect((await read(test)).lifeHappened).toBeNull();
    expect(await tap(test, sent, "undo")).toEqual({
      status: "refused",
      reason: "life-happened-unavailable",
    });
    expect((await todayRows(test, sent.planId)).map((row) => row.durationS)).toEqual([2700]);
  });

  it("offers nothing once a ride for today synced before any tap", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await rideToday(test);
    expect((await read(test)).lifeHappened).toBeNull();
    expect(await tap(test, sent, "cant-ride")).toEqual({
      status: "refused",
      reason: "life-happened-unavailable",
    });
    expect((await todayRows(test, sent.planId)).map((row) => row.durationS)).toEqual([5100]);
  });

  it("refuses a tap's intervals.icu confirm approved after today's ride synced", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    test.calendar.editByAthlete(sent.event.id, { durationS: 5_400 });
    await test.drain.kick();
    const before = await version(test, sent.planId);
    expect(await tap(test, sent, "cant-ride")).toMatchObject({ status: "life-happened-confirm" });
    const pending = (await listed(test)).find((change) => change.status === "pending");
    await rideToday(test);
    expect(
      await test.calendarOperations["plan.calendar"]({
        action: "approve-change",
        planId: sent.planId,
        changeId: pending?.changeId ?? "",
        expectedVersion: before,
        choice: "replace-edits",
        shown: (pending?.diff ?? []).flatMap((row) =>
          row.keptEdit === undefined
            ? []
            : [{ planWorkoutId: row.keptEdit.planWorkoutId, basis: row.keptEdit.basis }],
        ),
      }),
    ).toEqual({ status: "change-updated" });
    expect(await version(test, sent.planId)).toBe(before);
    expect((await todayRows(test, sent.planId)).map((row) => row.durationS)).toEqual([5100]);
  });

  it("asks first before replacing an edit the athlete kept, then writes once on approval", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    test.calendar.editByAthlete(sent.event.id, { durationS: 5_400 });
    await test.drain.kick();
    const card = { planId: sent.planId, planWorkoutId: sent.planWorkoutId };
    expect(await choose(test, "keep-change", card)).toEqual({
      status: "change-resolved",
      outcome: "kept",
    });
    await test.drain.kick();
    expect(writes(test).updates).toEqual([]);
    expect((await read(test)).lifeHappened?.confirm).toBe(true);
    const before = await version(test, sent.planId);
    expect(await tap(test, sent, "only-45-min")).toMatchObject({
      status: "life-happened-confirm",
    });
    await test.drain.kick();
    expect(writes(test).updates).toEqual([]);
    const pending = (await listed(test)).find((change) => change.status === "pending");
    expect(
      await test.calendarOperations["plan.calendar"]({
        action: "approve-change",
        planId: sent.planId,
        changeId: pending?.changeId ?? "",
        expectedVersion: before,
        choice: "replace-edits",
        shown: (pending?.diff ?? []).flatMap((row) =>
          row.keptEdit === undefined
            ? []
            : [{ planWorkoutId: row.keptEdit.planWorkoutId, basis: row.keptEdit.basis }],
        ),
      }),
    ).toMatchObject({ status: "change-approved" });
    await test.drain.kick();
    expect(writes(test).updates).toEqual([sent.event.id]);
    expect(test.calendar.events.find((entry) => entry.id === sent.event.id)?.durationS).toBe(2700);
  });

  it("asks first when today's workout was edited in intervals.icu, then writes over that version", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    test.calendar.editByAthlete(sent.event.id, { durationS: 5_400 });
    await test.drain.kick();
    expect((await read(test)).lifeHappened?.confirm).toBe(true);
    const before = await version(test, sent.planId);
    const result = await tap(test, sent, "only-45-min");
    expect(result).toMatchObject({ status: "life-happened-confirm" });
    expect(await version(test, sent.planId)).toBe(before);
    await test.drain.kick();
    expect(writes(test).updates).toEqual([]);
    const pending = (await listed(test)).find((change) => change.status === "pending");
    expect(pending?.diff[0]?.keptEdit).toMatchObject({ planWorkoutId: sent.planWorkoutId });
    expect((await read(test)).lifeHappened?.pendingChangeId).toBe(pending?.changeId);
    expect(
      await test.calendarOperations["plan.calendar"]({
        action: "approve-change",
        planId: sent.planId,
        changeId: pending?.changeId ?? "",
        expectedVersion: before,
        choice: "replace-edits",
        shown: (pending?.diff ?? []).flatMap((row) =>
          row.keptEdit === undefined
            ? []
            : [{ planWorkoutId: row.keptEdit.planWorkoutId, basis: row.keptEdit.basis }],
        ),
      }),
    ).toMatchObject({ status: "change-approved" });
    await test.drain.kick();
    expect(writes(test).updates).toEqual([sent.event.id]);
    expect(test.calendar.events.find((entry) => entry.id === sent.event.id)?.durationS).toBe(2700);
    expect((await read(test)).lifeHappened?.applied).toMatchObject({ option: "only-45-min" });
  });
});

describe("a Life happened tap beside Main Chat's pending change", () => {
  it("keeps Main Chat's change when today's workout was edited in intervals.icu", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    test.calendar.editByAthlete(sent.event.id, { durationS: 5_400 });
    await test.drain.kick();
    await propose(test, sent.planId, WEEKLY);
    const before = await version(test, sent.planId);
    const result = await tap(test, sent, "only-45-min");
    expect(await pendingKinds(test)).toEqual(["weekly-duration"]);
    expect(result).toEqual({ status: "refused", reason: "plan-change-refused" });
    expect(await version(test, sent.planId)).toBe(before);
  });

  it("proposes Main Chat's change again after an applied tap", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await propose(test, sent.planId, WEEKLY);
    expect(await tap(test, sent, "only-45-min")).toMatchObject({
      status: "life-happened-applied",
    });
    expect(await pendingKinds(test)).toEqual(["weekly-duration"]);
  });

  it("does not bring back a change the athlete said Not now to while the tap ran", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    const proposal = await propose(test, sent.planId, WEEKLY);
    aroundNextTransaction(test, {
      before: () => notNow(test, sent.planId, proposal.changeId),
    });
    expect(await tap(test, sent, "only-45-min")).toMatchObject({
      status: "life-happened-applied",
    });
    expect(await pendingKinds(test)).toEqual([]);
  });

  it("keeps a change Main Chat proposed while the tap ran", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    aroundNextTransaction(test, { before: () => propose(test, sent.planId, WEEKLY) });
    expect(await tap(test, sent, "only-45-min")).toMatchObject({
      status: "life-happened-applied",
    });
    expect(await pendingKinds(test)).toEqual(["weekly-duration"]);
  });

  it("does not replace a change Main Chat proposed right after the tap with the older one", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await propose(test, sent.planId, WEEKLY);
    aroundNextTransaction(test, { after: () => propose(test, sent.planId, NO_HARD_WEDNESDAY) });
    expect(await tap(test, sent, "only-45-min")).toMatchObject({
      status: "life-happened-applied",
    });
    expect(await pendingKinds(test)).toEqual(["hard-weekday"]);
  });
});

describe("the Keep it easy and I feel better confirms beside a tap", () => {
  it("withdraws the Keep it easy confirm when Undo takes back Tired or sick", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "tired-or-sick");
    await propose(test, sent.planId, { kind: "no-hard-training", ...KEEP_EASY });
    expect(await pendingKinds(test)).toEqual(["no-hard-training"]);
    expect(await tap(test, sent, "undo")).toMatchObject({ status: "life-happened-applied" });
    expect(await pendingKinds(test)).toEqual([]);
    expect((await read(test)).lifeHappened).toMatchObject({ applied: null, pendingChangeId: null });
  });

  it("withdraws the Keep it easy confirm when another option replaces Tired or sick", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "tired-or-sick");
    await propose(test, sent.planId, { kind: "no-hard-training", ...KEEP_EASY });
    expect(await tap(test, sent, "only-45-min")).toMatchObject({
      status: "life-happened-applied",
    });
    expect(await pendingKinds(test)).toEqual([]);
    expect((await read(test)).lifeHappened).toMatchObject({
      applied: { option: "only-45-min" },
      pendingChangeId: null,
    });
  });

  it("asks before a tap over an intervals.icu edit while I feel better waits for its OK", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "tired-or-sick");
    expect(
      await changeOf(test, sent.planId, { kind: "no-hard-training", ...KEEP_EASY }),
    ).toMatchObject({ status: "applied" });
    test.advanceDay();
    test.advanceDay();
    const friday = await sentOn(test, sent.planId, 19980904);
    test.calendar.editByAthlete(friday.event.id, { durationS: 4_800 });
    await test.drain.kick();
    const running = (await read(test)).keepingEasy;
    if (running === null) throw new Error("Expected Keep it easy to run");
    await propose(test, sent.planId, {
      kind: "end-no-hard-training",
      changeId: running.changeId,
      end: "1998-09-04",
    });
    expect(await tap(test, friday, "only-45-min")).toMatchObject({
      status: "life-happened-confirm",
    });
    expect(await pendingKinds(test)).toEqual(["life-happened"]);
  });
});

describe("Keep it easy until I feel better", () => {
  async function keptEasy(test: Harness) {
    const sent = await sentToday(test);
    await tap(test, sent, "tired-or-sick");
    expect(
      await changeOf(test, sent.planId, { kind: "no-hard-training", ...KEEP_EASY }),
    ).toMatchObject({ status: "applied" });
    return sent;
  }

  async function hardDays(test: Harness, planId: string) {
    return (await test.plans.readWorkouts(planId))
      .filter((row) => row.dateKey > TODAY && row.dateKey <= 19980909)
      .map((row) => `${row.dateKey} ${row.name}`);
  }

  it("turns only the hard workouts from tomorrow to six days later into easy rides", async () => {
    const test = await harness();
    const sent = await keptEasy(test);
    expect(await hardDays(test, sent.planId)).toEqual([
      "19980904 Endurance ride",
      "19980905 Long ride",
      "19980907 Endurance ride",
      "19980909 Easy ride",
    ]);
    const plan = await read(test);
    expect(plan.keepingEasy).toMatchObject({
      startDateKey: 19980903,
      endDateKey: 19980909,
      pendingChangeId: null,
    });
    expect(plan.lifeHappened?.applied?.keepEasyOffer).toBeNull();
    expect(plan.wasPlanned.map((entry) => `${entry.dateKey} ${entry.name}`)).toEqual([
      "19980902 Controlled effort",
      "19980909 Controlled effort",
    ]);
  });

  it("runs one at a time", async () => {
    const test = await harness();
    const sent = await keptEasy(test);
    expect(
      await changeOf(test, sent.planId, { kind: "no-hard-training", ...KEEP_EASY }),
    ).toMatchObject({ status: "rejected", reason: "invalid-intent" });
  });

  it("brings the hard workouts back when the athlete feels better", async () => {
    const test = await harness();
    const sent = await keptEasy(test);
    test.advanceDay();
    test.advanceDay();
    test.advanceDay();
    test.advanceDay();
    test.advanceDay();
    const keepEasy = (await read(test)).keepingEasy;
    if (keepEasy === null) throw new Error("Expected Keep it easy to run");
    expect(
      await changeOf(test, sent.planId, {
        kind: "end-no-hard-training",
        changeId: keepEasy.changeId,
        end: "1998-09-07",
      }),
    ).toMatchObject({ status: "applied" });
    expect(await hardDays(test, sent.planId)).toEqual([
      "19980904 Endurance ride",
      "19980905 Long ride",
      "19980907 Endurance ride",
      "19980909 Controlled effort",
    ]);
    expect((await read(test)).keepingEasy).toBeNull();
    expect((await listed(test)).flatMap((change) => change.receipt ?? [])).toEqual([
      { kind: "life-happened", date: "1998-09-02", result: { kind: "rest" } },
      { kind: "keep-easy", end: "1998-09-09", ended: null },
      { kind: "feel-better", hardFrom: "1998-09-08" },
    ]);
  });

  it("ends by itself after its end date with no write and a receipt", async () => {
    const test = await harness();
    const sent = await keptEasy(test);
    await test.drain.kick();
    const before = await version(test, sent.planId);
    while (test.today() <= 19980909) test.advanceDay();
    expect(test.today()).toBe(addCivilDays(19980909, 1));
    expect((await read(test)).keepingEasy).toBeNull();
    expect(await version(test, sent.planId)).toBe(before);
    const receipts = (await listed(test)).flatMap((change) => change.receipt ?? []);
    expect(receipts.at(-1)).toEqual({
      kind: "keep-easy",
      end: "1998-09-09",
      ended: { atMs: Date.parse("1998-09-10T00:00:00Z"), hardFrom: "1998-09-10" },
    });
  });
});

describe("which Life happened options today's workout gets", () => {
  async function todayDraft(
    patch: Partial<{ kind: "event" | "ftp-test" | "endurance"; minutes: number }>,
  ) {
    const test = await harness();
    const { draft } = await test.activate("fixed", START);
    if (draft === null) throw new Error("Expected a Draft");
    const today = draft.weeks
      .flatMap((week) => week.workouts)
      .find((workout) => workout.date === "1998-09-02");
    if (today === undefined) throw new Error("Expected today's workout");
    Object.assign(today, patch);
    return { draft, today };
  }

  const view = (
    draft: Awaited<ReturnType<typeof todayDraft>>["draft"],
    completed: readonly string[] = [],
  ) =>
    lifeHappenedToday({
      draft,
      date: "1998-09-02",
      changes: [],
      completedWorkoutIds: new Set(completed),
      rodeToday: false,
    });

  it("hides Only 45 min on a ride of exactly 45 minutes", async () => {
    const { draft } = await todayDraft({ minutes: 45 });
    expect(view(draft)?.options).toEqual(["cant-ride", "tired-or-sick"]);
  });

  it("offers only rest on an FTP test day", async () => {
    const { draft } = await todayDraft({ kind: "ftp-test", minutes: 60 });
    expect(view(draft)?.options).toEqual(["cant-ride", "tired-or-sick"]);
  });

  it("offers nothing on race day or on a workout already ridden", async () => {
    expect(view((await todayDraft({ kind: "event" })).draft)).toBeNull();
    const { draft, today } = await todayDraft({ kind: "endurance" });
    expect(view(draft, [today.id])).toBeNull();
  });
});

describe("the desktop Chat beside a confirm that waits in Calendar", () => {
  const chatPending = async (test: Harness) =>
    chatPlan(withoutCalendarConfirms(await test.listWithEveryChange())).pending;

  it("leaves out a tap's confirm over an intervals.icu edit", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    test.calendar.editByAthlete(sent.event.id, { durationS: 5_400 });
    await test.drain.kick();
    expect(await tap(test, sent, "cant-ride")).toMatchObject({ status: "life-happened-confirm" });
    expect(await pendingKinds(test)).toEqual(["life-happened"]);
    expect(await chatPending(test)).toEqual([]);
  });

  it("leaves out the Keep it easy confirm", async () => {
    const test = await harness();
    const sent = await sentToday(test);
    await tap(test, sent, "tired-or-sick");
    await propose(test, sent.planId, { kind: "no-hard-training", ...KEEP_EASY });
    expect(await pendingKinds(test)).toEqual(["no-hard-training"]);
    expect(await chatPending(test)).toEqual([]);
  });
});
