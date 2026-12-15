import { z } from "zod";
import type { ListPlansResult } from "@enduragent/coach-contract";
import type { CardWorkout, DesktopWorkoutSet } from "@enduragent/core";
import { icuEventType } from "@enduragent/engine/calendar";
import type { SqlStore } from "@enduragent/kernel/store";
import type { CustomWorkoutLedger, PlanRideOnDay } from "./ledger.js";

const planRideRows = z.array(
  z.object({
    id: z.string(),
    date_key: z.number().int(),
    sport: z.string(),
    name: z.string(),
    duration_s: z.number().int().nullable(),
  }),
);

const dateOfKey = (key: number) => {
  const text = String(key).padStart(8, "0");
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
};

export function newRideDays(workouts: readonly CardWorkout[]): string[] {
  const days = workouts.flatMap(({ change }) =>
    change.kind === "add" && change.prepared.sport === "cycling" ? [change.prepared.date] : [],
  );
  return [...new Set(days)];
}

export async function planRidesOn(
  days: readonly string[],
  plans: () => Promise<ListPlansResult>,
  store: Pick<SqlStore, "all">,
): Promise<PlanRideOnDay[]> {
  if (days.length === 0) return [];
  const planId = (await plans()).active?.planId;
  if (planId === undefined) return [];
  const keys = days.map((day) => Number(day.replaceAll("-", "")));
  const rows = planRideRows.parse(
    await store.all(
      `SELECT id, date_key, sport, name, duration_s FROM plan_workout
       WHERE plan_id = ? AND date_key IN (${keys.map(() => "?").join(",")})
       ORDER BY date_key, id`,
      [planId, ...keys],
    ),
  );
  return rows
    .filter(({ sport }) => icuEventType(sport) === "Ride")
    .map((row) => ({
      planWorkoutId: row.id,
      date: dateOfKey(row.date_key),
      name: row.name,
      durationSeconds: row.duration_s,
    }));
}

export async function rememberSent(set: DesktopWorkoutSet, ledger: CustomWorkoutLedger) {
  for (const owed of set.unposted())
    await ledger.sent(owed.setId, owed.changes, owed.result !== null);
  const open = set.read();
  if (open !== null) await ledger.sent(open.setId, open.changes, false);
}
