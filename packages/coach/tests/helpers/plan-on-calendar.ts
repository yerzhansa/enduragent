import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { PLAN_MIRROR_EXTERNAL_ID_PREFIX } from "@enduragent/engine";
import type { FilledCalendar } from "../../../core/tests/helpers/filled-calendar.js";
import { createPlanMirrorCalendarAdapter } from "../../src/planning-calendar.js";
import { createPlanCalendarDrain } from "../../src/plan-calendar-drain.js";
import { createPlanCalendarOperations } from "../../src/plan-calendar-operations.js";
import { createPlanCreationOperations } from "../../src/plan-creation-operations.js";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { createPlanChangeOperations } from "../../src/plan-change-operations.js";
import { activatePlanCreation, FITNESS_INPUTS, FIXED_WEEK } from "./plan-creation-v2.js";

const TODAY = "1998-03-03";

/** A real Plan in `store`, which the real drain sends to the fake intervals.icu calendar. */
export function planOnCalendar(store: SqlStore, calendar: FilledCalendar) {
  let sequence = 100;
  const nowMs = Date.parse(`${TODAY}T10:00:00.000Z`);
  const todayDateKey = () => Number(TODAY.replaceAll("-", ""));
  const nextId = () => `plan-on-calendar-${++sequence}`;
  const identity = {
    deviceId: async () => "plan-on-calendar",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: nowMs, counter: ++sequence }),
  };
  const dependencies = {
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey,
    now: () => nowMs,
    calendarConnected: () => true,
  };
  const creation = createPlanCreationOperations({
    ...dependencies,
    repository: createPlanCreationRepository(store),
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    today: () => TODAY,
  });
  const changes = createPlanChangeOperations({
    ...dependencies,
    eventSources: { read: async () => [] },
    ftp: createCyclingPlanFtpAdapter({
      readManual: async () => null,
      readIntervalsFtp: async () => null,
      readIntervalsEftp: async () => null,
      saveManual: async () => undefined,
      refreshIntervals: async () => undefined,
    }),
    logger: { warn: () => undefined },
    calendarConnected: async () => true,
  });
  const mirror = createPlanMirrorCalendarAdapter(calendar.client, {
    writeSnapshot: () => Promise.reject(new TypeError("This test reads no ride files.")),
  });
  const drain = createPlanCalendarDrain({
    ...dependencies,
    calendar: mirror,
    logger: { warn: () => undefined },
    ftp: { athleteId: () => calendar.now.account },
  });
  const operations = createPlanCalendarOperations({
    store,
    todayDateKey,
    now: () => nowMs,
    calendarConnected: () => true,
    dateKeyOfMs: todayDateKey,
    changed: async () => undefined,
    drainIdle: async () => undefined,
    calendar: mirror,
    identity,
    changes,
  });
  /** The Plan's workouts on intervals.icu. With `later`, only those after today. */
  const planEvents = (later?: "later") =>
    calendar
      .events()
      .filter(({ externalId }) => externalId?.startsWith(PLAN_MIRROR_EXTERNAL_ID_PREFIX))
      .filter(({ startDateLocal = "" }) => later === undefined || startDateLocal.slice(0, 10) > TODAY);

  return {
    creation,
    operations,
    planEvents,
    list: () => creation["plan.list"]({}),
    /** Activates a Plan that rides every day, or replaces the active one, and sends its first weeks. */
    async activate(): Promise<string> {
      const { planId } = await activatePlanCreation(
        creation,
        {
          ...FITNESS_INPUTS,
          week: { ...FIXED_WEEK, usableWeekdays: [1, 2, 3, 4, 5, 6, 7] },
          overrides: { start: TODAY },
        },
        nextId,
      );
      const approved = await operations["plan.calendar"]({
        action: "approve-weeks",
        planId,
        scope: { kind: "first-weeks" },
      });
      if (approved.status !== "approved") throw new Error(`Expected Approve: ${approved.status}`);
      await drain.kick();
      return planId;
    },
    async end(): Promise<void> {
      const { active } = await creation["plan.list"]({});
      if (active === null) throw new Error("No Plan is active.");
      const closed = await creation["plan.close"]({
        commandId: nextId(),
        planId: active.planId,
        expectedVersion: active.version,
      });
      if (closed.status !== "closed") throw new Error(`Expected End: ${closed.status}`);
      await drain.kick();
    },
    async move(planWorkoutId: string, toDate: string): Promise<void> {
      const { active } = await creation["plan.list"]({});
      if (active === null) throw new Error("No Plan is active.");
      const moved = await operations["plan.calendar"]({
        action: "move-workout",
        planId: active.planId,
        planWorkoutId,
        toDateKey: Number(toDate.replaceAll("-", "")),
        swap: false,
      });
      if (moved.status !== "moved") throw new Error(`Expected Move: ${moved.status}`);
      await drain.kick();
    },
    async rideOn(date: string): Promise<{ readonly id: string; readonly name: string }> {
      const [ride] = (await store.all(
        `SELECT plan_workout.id, plan_workout.name FROM plan_workout
         JOIN planning_plan ON planning_plan.plan_id = plan_workout.plan_id
         WHERE planning_plan.status = 'active' AND plan_workout.sport = 'Ride' AND plan_workout.date_key = ?`,
        [Number(date.replaceAll("-", ""))],
      )) as unknown as { id: string; name: string }[];
      if (ride === undefined) throw new Error(`The Plan has no ride on ${date}.`);
      return ride;
    },
    close: () => drain.close(),
  };
}

export type PlanOnCalendar = ReturnType<typeof planOnCalendar>;
