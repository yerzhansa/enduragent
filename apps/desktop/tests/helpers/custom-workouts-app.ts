import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CustomWorkoutsParamsSchema,
  type CustomWorkoutsOperations,
} from "@enduragent/coach-contract";
import { COACH_EXTERNAL_ID_PREFIX } from "@enduragent/engine/sport";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCustomWorkouts } from "../../../../packages/coach/src/custom-workouts/operations.js";
import type { CustomWorkoutCalendar } from "../../../../packages/coach/src/custom-workouts/read.js";
import type { DesktopFixtureScript } from "./desktop-fixture.js";
import { PlanCreationBackend } from "./plan-creation-backend.js";

export interface PlanRide {
  readonly id: string;
  readonly date: string;
  readonly name: string;
}

function isoOf(dateKey: number): string {
  const text = String(dateKey);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

export async function planRides(databasePath: string, from: string): Promise<PlanRide[]> {
  const store = openSqliteStorage(databasePath);
  try {
    const rows = (await store.all(
      `SELECT plan_workout.id, plan_workout.date_key, plan_workout.name FROM plan_workout
       JOIN planning_plan ON planning_plan.plan_id = plan_workout.plan_id
       WHERE planning_plan.status = 'active' AND plan_workout.sport = 'Ride' AND plan_workout.date_key >= ?
       ORDER BY plan_workout.date_key, plan_workout.id`,
      [Number(from.replaceAll("-", ""))],
    )) as unknown as { id: string; date_key: number; name: string }[];
    return rows.map((row) => ({ id: row.id, date: isoOf(row.date_key), name: row.name }));
  } finally {
    await store.close();
  }
}

export async function seedActivePlan(athleteHome: string, today: string): Promise<PlanRide> {
  const storeDir = join(athleteHome, "store");
  await mkdir(storeDir, { recursive: true, mode: 0o700 });
  const databasePath = join(storeDir, "store.db");
  const backend = new PlanCreationBackend(databasePath);
  try {
    backend.setCivilDate(today);
    await backend.open();
    await backend.seedActiveTraining();
  } finally {
    await backend.close();
  }
  const [ride] = await planRides(databasePath, today);
  if (ride === undefined) throw new Error(`The seeded Plan has no ride from ${today}.`);
  return ride;
}

export interface CustomEvent {
  readonly id: number;
  readonly category: "WORKOUT";
  readonly type: "Ride";
  readonly name: string;
  readonly startDateLocal: string;
  readonly movingTime: number;
  readonly description: string;
  readonly externalId: string;
}

const notFound = { ok: false, error: { kind: "NotFound", status: 404, body: null } } as const;

export class CustomWorkoutCalendarFake {
  readonly events = new Map<number, CustomEvent>();
  readonly deletes: number[] = [];
  readonly updates: number[] = [];
  refuseDeletes = false;
  private heldUpdate: { readonly released: Promise<void>; readonly lands: boolean } | null = null;
  private heldGet: { readonly released: Promise<void>; readonly reached: () => void } | null = null;
  private nextId = 7_001;
  private readonly ledger: { readonly path: string; readonly sent: unknown[] };
  private readonly operations: CustomWorkoutsOperations;

  constructor(dataDir: string) {
    this.ledger = { path: join(dataDir, "custom-workouts.json"), sent: [] };
    this.operations = createCustomWorkouts({ dataDir, calendar: () => this.client() });
  }

  async add(
    workout: Pick<CustomEvent, "name" | "movingTime"> & {
      readonly date: string;
      readonly replaces?: { readonly planWorkoutId: string; readonly name: string };
    },
  ): Promise<CustomEvent> {
    const id = this.nextId++;
    const event: CustomEvent = {
      id,
      category: "WORKOUT",
      type: "Ride",
      name: workout.name,
      startDateLocal: `${workout.date}T00:00:00`,
      movingTime: workout.movingTime,
      description: "- 10m 90-100w\n- 40m 120w",
      externalId: `${COACH_EXTERNAL_ID_PREFIX}custom-${id}`,
    };
    this.events.set(id, event);
    this.ledger.sent.push({
      changeId: `seed-${id}`,
      externalId: event.externalId,
      eventId: null,
      version: {
        date: workout.date,
        name: workout.name,
        durationSeconds: workout.movingTime,
        description: event.description,
      },
      replaces: workout.replaces ?? null,
    });
    await writeFile(
      this.ledger.path,
      JSON.stringify({ version: 1, sent: this.ledger.sent, replacing: [] }),
    );
    return event;
  }

  holdNextUpdate(released: Promise<void>, outcome: "lands" | "fails"): void {
    this.heldUpdate = { released, lands: outcome === "lands" };
  }

  holdNextGet(released: Promise<void>): { readonly reached: Promise<void> } {
    let reached: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    this.heldGet = { released, reached };
    return { reached: arrived };
  }

  editInIntervals(id: number, change: Partial<CustomEvent>): void {
    const event = this.events.get(id);
    if (event === undefined) throw new Error(`No custom workout ${id}.`);
    this.events.set(id, { ...event, ...change });
  }

  wrap(base: DesktopFixtureScript): DesktopFixtureScript {
    return {
      ...base,
      onRequest: async (value) => {
        const request = value as { readonly method: string; readonly params: unknown };
        if (request.method !== "custom_workouts") return base.onRequest(value);
        const params = CustomWorkoutsParamsSchema.parse(request.params);
        return [JSON.stringify(await this.operations.custom_workouts(params))];
      },
    };
  }

  private client(): CustomWorkoutCalendar {
    const value = <T>(found: T) => ({ ok: true, value: found }) as const;
    return {
      events: {
        list: async ({ oldest, newest }) =>
          value(
            [...this.events.values()].filter((event) => {
              const day = event.startDateLocal.slice(0, 10);
              return day >= oldest && day <= newest;
            }),
          ),
        get: async (id) => {
          const held = this.heldGet;
          this.heldGet = null;
          held?.reached();
          await held?.released;
          const event = this.events.get(id);
          return event === undefined ? notFound : value(event);
        },
        update: async (id, input) => {
          this.updates.push(id);
          const held = this.heldUpdate;
          this.heldUpdate = null;
          await held?.released;
          if (held?.lands === false)
            return { ok: false, error: { kind: "Http", status: 500, body: null } } as const;
          const event = this.events.get(id);
          if (event === undefined) return notFound;
          const updated = { ...event, ...input } as CustomEvent;
          this.events.set(id, updated);
          return value(updated);
        },
        delete: async (id) => {
          this.deletes.push(id);
          if (this.refuseDeletes)
            return { ok: false, error: { kind: "Http", status: 400, body: null } } as const;
          this.events.delete(id);
          return value({});
        },
      },
    } as CustomWorkoutCalendar;
  }
}
