import type { PlanCalendarRpcParams, PlanChangeIntent } from "@enduragent/coach-contract";
import { addCivilDays, createPlanWorkoutMatchRepository } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { choose, harness } from "./helpers/calendar-drain-harness.js";

type Harness = Awaited<ReturnType<typeof harness>>;

function isoWeekday(dateKey: number): number {
  const day = new Date(
    Date.UTC(Math.floor(dateKey / 10_000), (Math.floor(dateKey / 100) % 100) - 1, dateKey % 100),
  ).getUTCDay();
  return day === 0 ? 7 : day;
}

async function sentPlan(test: Harness) {
  const { planId } = await test.activate();
  await test.approve(planId);
  await test.drain.kick();
  const event = test.calendar.events.find((entry) => entry.dateKey > addCivilDays(test.today(), 1));
  if (event?.durationS == null) throw new Error("Expected a later event with a length");
  const planWorkoutId = event.externalId?.split(":").at(-1) ?? "";
  const others = test.calendar.events.filter(
    (entry) =>
      entry.id !== event.id &&
      isoWeekday(entry.dateKey) === isoWeekday(event.dateKey) &&
      entry.dateKey > test.today(),
  );
  return { planId, planWorkoutId, event, others, day: isoWeekday(event.dateKey) };
}

async function keepEdit(
  test: Harness,
  edit: (eventId: number) => void,
): Promise<Awaited<ReturnType<typeof sentPlan>>> {
  const sent = await sentPlan(test);
  edit(sent.event.id);
  await test.drain.kick();
  expect(
    await choose(test, "keep-change", { planId: sent.planId, planWorkoutId: sent.planWorkoutId }),
  ).toEqual({ status: "change-resolved", outcome: "kept" });
  return sent;
}

async function version(test: Harness): Promise<number> {
  const listed = await test.creation["plan.list"]({});
  if (listed.active === null) throw new Error("Expected an active Plan");
  return listed.active.version;
}

async function preview(test: Harness, planId: string, intent: PlanChangeIntent) {
  const result = await test.changes["plan_change.preview"]({
    commandId: `coach-preview-${intent.kind}-${await version(test)}`,
    planId,
    expectedVersion: await version(test),
    intent,
  });
  if (result.status !== "previewed")
    throw new Error(`Expected a coach preview, got ${result.status}`);
  return result.change;
}

async function pending(test: Harness) {
  const change = (await test.creation["plan.list"]({})).changes.find(
    (entry) => entry.status === "pending",
  );
  if (change === undefined) throw new Error("Expected a pending Plan Change");
  return change;
}

function shown(change: Awaited<ReturnType<typeof pending>>) {
  return change.diff.flatMap((row) =>
    row.keptEdit === undefined
      ? []
      : [{ planWorkoutId: row.keptEdit.planWorkoutId, basis: row.keptEdit.basis }],
  );
}

async function approve(
  test: Harness,
  planId: string,
  choice: "replace-edits" | "keep-edits",
  change?: Awaited<ReturnType<typeof pending>>,
) {
  const card = change ?? (await pending(test));
  const request: PlanCalendarRpcParams = {
    action: "approve-change",
    planId,
    changeId: card.changeId,
    expectedVersion: await version(test),
    choice,
    shown: shown(card),
  };
  return test.calendarOperations["plan.calendar"](request);
}

const StoredCopySchema = z.object({
  kind: z.string(),
  owner: z.string().optional(),
  baseline: z.object({ owner: z.string() }).loose().optional(),
});

async function copyOf(test: Harness, planWorkoutId: string) {
  const row = await test.store.get("SELECT state_json FROM plan_icu_copy WHERE plan_workout_id=?", [
    planWorkoutId,
  ]);
  const copy = StoredCopySchema.parse(JSON.parse(z.string().parse(row?.state_json)));
  return { kind: copy.kind, owner: copy.baseline?.owner ?? copy.owner ?? null };
}

async function planMinutes(test: Harness, planId: string, planWorkoutId: string) {
  const row = (await test.plans.readWorkouts(planId)).find((entry) => entry.id === planWorkoutId);
  return row?.durationS == null ? null : row.durationS / 60;
}

function updatesTo(test: Harness, eventId: number) {
  return test.calendar.updates.filter((update) => update.eventId === eventId);
}

async function keptAWeekFromToday(test: Harness) {
  const { planId } = await test.activate();
  await test.approve(planId);
  await test.drain.kick();
  const long = test.calendar.events.filter((entry) => (entry.durationS ?? 0) > 3_600);
  const today = long
    .filter((entry) => entry.dateKey >= test.today())
    .sort((left, right) => left.dateKey - right.dateKey)
    .find((entry) =>
      long.some(
        (other) => other.dateKey === addCivilDays(entry.dateKey, 7) && other.durationS !== 4_200,
      ),
    );
  const event = long.find((entry) => entry.dateKey === addCivilDays(today?.dateKey ?? 0, 7));
  if (today === undefined || event === undefined)
    throw new Error("Expected two long workouts on one weekday a week apart, the later not 70 min");
  while (test.today() < today.dateKey) test.advanceDay();
  const planWorkoutId = event.externalId?.split(":").at(-1) ?? "";
  test.calendar.editByAthlete(event.id, { durationS: 4_200 });
  await test.drain.kick();
  expect(await choose(test, "keep-change", { planId, planWorkoutId })).toEqual({
    status: "change-resolved",
    outcome: "kept",
  });
  return { planId, planWorkoutId, event, today, day: isoWeekday(today.dateKey) };
}

async function cardOverKept(test: Harness, kept: Awaited<ReturnType<typeof keptAWeekFromToday>>) {
  await preview(test, kept.planId, { kind: "weekday-duration", day: kept.day, minutes: 60 });
  const card = await pending(test);
  expect(shown(card).map((row) => row.planWorkoutId)).toEqual([kept.planWorkoutId]);
  return card;
}

describe("A coach Change Set over a kept intervals.icu edit", () => {
  it("marks a coach change over a kept edit as replacing it", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) =>
      test.calendar.editByAthlete(id, { durationS: 4_200 }),
    );
    const editedAt = test.calendar.events.find((entry) => entry.id === sent.event.id)?.updated;
    await preview(test, sent.planId, { kind: "weekday-duration", day: sent.day, minutes: 60 });
    const change = await pending(test);
    const marked = change.diff.filter((row) => row.keptEdit !== undefined);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({
      before: { minutes: 70 },
      after: { minutes: 60 },
      keptEdit: {
        planWorkoutId: sent.planWorkoutId,
        basis: expect.stringMatching(/^[0-9a-f]{64}$/u),
        edit: "shortened",
        editedAt,
        updated: false,
      },
    });
    expect(change.diff.length).toBeGreaterThan(1);
  });

  it("sends the coach's version over a kept edit only after Approve replaces it", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) =>
      test.calendar.editByAthlete(id, { durationS: 4_200 }),
    );
    const coach = await preview(test, sent.planId, {
      kind: "weekday-duration",
      day: sent.day,
      minutes: 60,
    });
    await test.drain.kick();
    expect(updatesTo(test, sent.event.id)).toEqual([]);
    expect(await approve(test, sent.planId, "replace-edits")).toEqual({
      status: "change-approved",
      intervals: "waiting",
    });
    expect(await planMinutes(test, sent.planId, sent.planWorkoutId)).toBe(60);
    await test.drain.kick();
    await test.drain.kick();
    expect(updatesTo(test, sent.event.id)).toHaveLength(1);
    expect(updatesTo(test, sent.event.id)[0]).toMatchObject({ durationS: 3_600 });
    expect(await copyOf(test, sent.planWorkoutId)).toEqual({ kind: "on-icu", owner: "plan" });
    const titled = (await test.creation["plan.list"]({})).changes.filter(
      (change) => change.title === coach.title,
    );
    expect(titled.map((change) => change.status)).toEqual(["applied"]);
  });

  it("writes the coach's version at once on Approve and says intervals.icu has it", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) =>
      test.calendar.editByAthlete(id, { durationS: 4_200 }),
    );
    await preview(test, sent.planId, { kind: "weekday-duration", day: sent.day, minutes: 60 });
    test.changed.mockImplementation(async () => {
      await test.drain.kick();
      await test.drain.idle();
    });

    const approved = await approve(test, sent.planId, "replace-edits");

    expect(updatesTo(test, sent.event.id)).toEqual([expect.objectContaining({ durationS: 3_600 })]);
    expect(approved).toEqual({ status: "change-approved", intervals: "written-later-weeks" });
  });

  it("keeps the athlete's edit and the Plan's kept version on Approve, keep my", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) =>
      test.calendar.editByAthlete(id, { durationS: 4_200 }),
    );
    const other = sent.others.find((entry) => entry.dateKey <= addCivilDays(test.today(), 13));
    if (other === undefined) throw new Error("Expected another workout on the same weekday");
    const proposed = await preview(test, sent.planId, {
      kind: "weekday-duration",
      day: sent.day,
      minutes: 60,
    });
    expect(await approve(test, sent.planId, "keep-edits")).toEqual({
      status: "change-approved",
      intervals: "waiting",
    });
    const approved = (await test.creation["plan.list"]({})).changes.find(
      (change) => change.title === proposed.title && change.changeId !== proposed.changeId,
    );
    expect(approved?.totals.before).toEqual(proposed.totals.before);
    expect(approved?.totals.after.plan).toBe(proposed.totals.after.plan + 10);
    await test.drain.kick();
    expect(await planMinutes(test, sent.planId, sent.planWorkoutId)).toBe(70);
    expect(await copyOf(test, sent.planWorkoutId)).toEqual({
      kind: "on-icu",
      owner: "athlete-edit",
    });
    expect(updatesTo(test, sent.event.id)).toEqual([]);
    expect(updatesTo(test, other.id)).toHaveLength(1);
    expect(updatesTo(test, other.id)[0]).toMatchObject({ durationS: 3_600 });
    expect(test.calendar.events.find((entry) => entry.id === sent.event.id)?.durationS).toBe(4_200);
  });

  it("re-proposes a coach change that a Keep superseded, marked as updated", async () => {
    const test = await harness();
    const sent = await sentPlan(test);
    const coach = await preview(test, sent.planId, {
      kind: "weekday-duration",
      day: sent.day,
      minutes: 60,
    });
    test.calendar.editByAthlete(sent.event.id, { durationS: 4_200 });
    await test.drain.kick();
    expect(
      await choose(test, "keep-change", { planId: sent.planId, planWorkoutId: sent.planWorkoutId }),
    ).toEqual({ status: "change-resolved", outcome: "kept" });
    const change = await pending(test);
    expect(change.changeId).not.toBe(coach.changeId);
    expect(change.intent).toEqual(coach.intent);
    expect(change.diff.find((row) => row.keptEdit !== undefined)?.keptEdit).toMatchObject({
      planWorkoutId: sent.planWorkoutId,
      edit: "shortened",
      updated: true,
    });
    const listed = (await test.creation["plan.list"]({})).changes;
    expect(listed.filter((entry) => entry.title === coach.title)).toHaveLength(1);
  });

  it("refreshes instead of approving when a row became a kept edit after it was shown", async () => {
    const test = await harness();
    const sent = await sentPlan(test);
    const coach = await preview(test, sent.planId, {
      kind: "weekday-duration",
      day: sent.day,
      minutes: 60,
    });
    const before = await pending(test);
    expect(shown(before)).toEqual([]);
    test.calendar.editByAthlete(sent.event.id, { description: "Ride by feel" });
    await test.drain.kick();
    expect(
      await choose(test, "keep-change", { planId: sent.planId, planWorkoutId: sent.planWorkoutId }),
    ).toEqual({ status: "change-resolved", outcome: "kept" });
    expect(await approve(test, sent.planId, "replace-edits", before)).toEqual({
      status: "change-updated",
    });
    const refreshed = await pending(test);
    expect(refreshed.changeId).not.toBe(coach.changeId);
    expect(refreshed.diff.find((row) => row.keptEdit !== undefined)?.keptEdit).toMatchObject({
      planWorkoutId: sent.planWorkoutId,
      edit: "changed",
      updated: true,
    });
    expect(
      await approve(test, sent.planId, "replace-edits", { ...refreshed, diff: before.diff }),
    ).toEqual({ status: "change-updated" });
    await test.drain.kick();
    expect(updatesTo(test, sent.event.id)).toEqual([]);
  });

  it("refuses a plain Apply that would replace a kept edit", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) =>
      test.calendar.editByAthlete(id, { durationS: 4_200 }),
    );
    const coach = await preview(test, sent.planId, {
      kind: "weekday-duration",
      day: sent.day,
      minutes: 60,
    });
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "plain-apply-over-kept",
        planId: sent.planId,
        changeId: coach.changeId,
        expectedVersion: await version(test),
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "stale-version" });
    expect(await planMinutes(test, sent.planId, sent.planWorkoutId)).toBe(70);
    await test.drain.kick();
    expect(updatesTo(test, sent.event.id)).toEqual([]);
  });

  it("keeps a second edit to a workout already kept", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) =>
      test.calendar.editByAthlete(id, { durationS: 4_200 }),
    );
    test.calendar.editByAthlete(sent.event.id, { durationS: 4_800 });
    await test.drain.kick();
    expect(
      await choose(test, "keep-change", { planId: sent.planId, planWorkoutId: sent.planWorkoutId }),
    ).toEqual({ status: "change-resolved", outcome: "kept" });
    expect(await planMinutes(test, sent.planId, sent.planWorkoutId)).toBe(80);
  });

  it("puts a kept delete back when a marked coach change is approved", async () => {
    const test = await harness();
    const sent = await keepEdit(test, (id) => test.calendar.deleteByAthlete(id));
    expect(await copyOf(test, sent.planWorkoutId)).toMatchObject({ kind: "removed-by-you" });
    await preview(test, sent.planId, { kind: "weekday-duration", day: sent.day, minutes: 60 });
    const change = await pending(test);
    expect(change.diff.find((row) => row.keptEdit !== undefined)?.keptEdit).toMatchObject({
      planWorkoutId: sent.planWorkoutId,
      edit: "deleted",
      editedAt: null,
    });
    const creates = test.calendar.creates.length;
    expect(await approve(test, sent.planId, "replace-edits")).toEqual({
      status: "change-approved",
      intervals: "waiting",
    });
    expect(await copyOf(test, sent.planWorkoutId)).toMatchObject({ kind: "not-sent" });
    await test.drain.kick();
    expect(test.calendar.creates.slice(creates)).toEqual([
      expect.objectContaining({ dateKey: sent.event.dateKey, durationS: 3_600 }),
    ]);
  });
});

describe("A failed Approve over a kept intervals.icu edit", () => {
  it("keeps the edit as the athlete's when the day changes before Approve", async () => {
    const test = await harness();
    const kept = await keptAWeekFromToday(test);
    const card = await cardOverKept(test, kept);
    test.advanceDay();
    expect(await approve(test, kept.planId, "replace-edits", card)).not.toEqual({
      status: "change-approved",
    });
    expect(await copyOf(test, kept.planWorkoutId)).toEqual({
      kind: "on-icu",
      owner: "athlete-edit",
    });
    expect(await planMinutes(test, kept.planId, kept.planWorkoutId)).toBe(70);
  });

  it("keeps the edit as the athlete's when a changed workout is ridden before Approve", async () => {
    const test = await harness();
    const kept = await keptAWeekFromToday(test);
    const card = await cardOverKept(test, kept);
    await createPlanWorkoutMatchRepository(test.store).observe({
      id: `${"0".repeat(24)}M9`,
      planId: kept.planId,
      planWorkoutId: kept.today.externalId?.split(":").at(-1) ?? "",
      activityId: "9".repeat(64),
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision: "confirmed",
      activityDateKey: test.today(),
      activitySport: "cycling",
      activityDurationS: kept.today.durationS ?? null,
      observedAtMs: 1,
      decidedAtMs: 1,
      deviceId: "calendar-drain-test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
    expect(await approve(test, kept.planId, "replace-edits", card)).not.toEqual({
      status: "change-approved",
    });
    expect(await copyOf(test, kept.planWorkoutId)).toEqual({
      kind: "on-icu",
      owner: "athlete-edit",
    });
    expect(await planMinutes(test, kept.planId, kept.planWorkoutId)).toBe(70);
  });

  it("still marks the next coach change over the edit, and sends nothing over it", async () => {
    const test = await harness();
    const kept = await keptAWeekFromToday(test);
    const card = await cardOverKept(test, kept);
    test.advanceDay();
    expect(await approve(test, kept.planId, "replace-edits", card)).not.toEqual({
      status: "change-approved",
    });
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "next-coach-preview",
        planId: kept.planId,
        expectedVersion: await version(test),
        intent: { kind: "weekday-duration", day: kept.day, minutes: 50 },
      }),
    ).toMatchObject({ status: "previewed" });
    const next = await pending(test);
    expect(shown(next).map((row) => row.planWorkoutId)).toEqual([kept.planWorkoutId]);
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "plain-apply-after-failed-approve",
        planId: kept.planId,
        changeId: next.changeId,
        expectedVersion: await version(test),
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "stale-version" });
    await test.drain.kick();
    await test.drain.kick();
    expect(updatesTo(test, kept.event.id)).toEqual([]);
    expect(test.calendar.events.find((entry) => entry.id === kept.event.id)?.durationS).toBe(4_200);
  });
});
