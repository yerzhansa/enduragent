import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicWriteJson, type CardWorkout } from "@enduragent/core";

const day = z.iso.date();
const versionSchema = z.strictObject({
  date: day,
  name: z.string(),
  durationSeconds: z.number().nonnegative().nullable(),
  description: z.string().nullable(),
});
export type CustomWorkoutVersion = z.infer<typeof versionSchema>;

const planRideSchema = z.strictObject({
  planWorkoutId: z.string().min(1),
  date: day,
  name: z.string().min(1),
  durationSeconds: z.number().int().nonnegative().nullable(),
});
export type PlanRideOnDay = z.infer<typeof planRideSchema>;

const sentSchema = z.strictObject({
  changeId: z.string(),
  externalId: z.string().nullable(),
  eventId: z.number().int().nullable(),
  version: versionSchema,
  replaces: planRideSchema.pick({ planWorkoutId: true, name: true }).nullable(),
});
export type SentCustomWorkout = z.infer<typeof sentSchema>;

const ledgerSchema = z.strictObject({
  version: z.literal(1),
  sent: z.array(sentSchema),
  replacing: z.array(z.strictObject({ setId: z.string(), planRides: z.array(planRideSchema) })),
});
type Ledger = z.infer<typeof ledgerSchema>;

const EMPTY: Ledger = { version: 1, sent: [], replacing: [] };

/** A workout on intervals.icu, as far as the ledger needs to know it. */
export interface CalendarWorkout {
  readonly id: number;
  readonly externalId: string | null;
}

export interface CustomWorkoutLedger {
  /** The newest version that the athlete sent or kept, and the Plan ride it replaces. */
  sentAs(workout: CalendarWorkout): Promise<Pick<SentCustomWorkout, "version" | "replaces"> | null>;
  replacing(setId: string): Promise<readonly PlanRideOnDay[]>;
  /** Replace with these Plan rides, or Add alongside with none. Saved before the send. */
  choose(setId: string, planRides: readonly PlanRideOnDay[]): Promise<void>;
  /** Remembers each sent workout, and marks the Plan ride it replaces. Safe to call again. */
  sent(setId: string, workouts: readonly CardWorkout[], decided: boolean): Promise<void>;
  keep(workout: CalendarWorkout, version: CustomWorkoutVersion): Promise<void>;
  forget(workout: CalendarWorkout): Promise<void>;
}

const sameWorkout = (entry: SentCustomWorkout, workout: CalendarWorkout) =>
  entry.eventId === workout.id ||
  (entry.externalId !== null && entry.externalId === workout.externalId);

function remembered(
  ledger: Ledger,
  { change, delivery }: CardWorkout,
  planRides: readonly PlanRideOnDay[],
): Ledger {
  if (delivery !== "sent" || ledger.sent.some((entry) => entry.changeId === change.id)) return ledger;
  if (change.kind === "delete") {
    const { eventId } = change.reviewed;
    return { ...ledger, sent: ledger.sent.filter((entry) => entry.eventId !== eventId) };
  }
  const { version, externalId, eventId, replaced } =
    change.kind === "add"
      ? {
          version: change.prepared,
          externalId: change.recoveryIdentity,
          eventId: null,
          replaced: planRides.find(
            ({ date }) => change.prepared.sport === "cycling" && date === change.prepared.date,
          ),
        }
      : { version: change.desired, externalId: null, eventId: change.reviewed.eventId };
  const { date, name, durationSeconds, description } = version;
  const replaces =
    replaced === undefined
      ? null
      : { planWorkoutId: replaced.planWorkoutId, name: replaced.name };
  const entry = {
    changeId: change.id,
    externalId,
    eventId,
    version: { date, name: name ?? "", durationSeconds, description },
    replaces,
  };
  return { ...ledger, sent: [...ledger.sent, entry] };
}

const ledgers = new Map<string, CustomWorkoutLedger>();

/** What the coach process remembers of the custom workouts it sent. One per data folder. */
export function customWorkoutLedger(dataDir: string): CustomWorkoutLedger {
  const path = join(dataDir, "custom-workouts.json");
  const opened = ledgers.get(path);
  if (opened !== undefined) return opened;
  let current: Ledger | undefined;
  let saves: Promise<unknown> = Promise.resolve();

  async function load(): Promise<Ledger> {
    if (current !== undefined) return current;
    try {
      current = ledgerSchema.parse(JSON.parse(await readFile(path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      current = EMPTY;
    }
    return current;
  }

  function update(change: (ledger: Ledger) => Ledger): Promise<void> {
    const next = saves.then(async () => {
      const before = await load();
      const after = change(before);
      if (after === before) return;
      await atomicWriteJson(path, after);
      current = after;
    });
    saves = next.catch((error: unknown) => error);
    return next;
  }

  const ledger: CustomWorkoutLedger = {
    async sentAs(workout) {
      await saves;
      const matches = (await load()).sent.filter((entry) => sameWorkout(entry, workout));
      const newest = matches.at(-1);
      if (newest === undefined) return null;
      const replaces = matches.findLast((entry) => entry.replaces !== null)?.replaces ?? null;
      return { version: newest.version, replaces };
    },
    async replacing(setId) {
      await saves;
      return (await load()).replacing.find((choice) => choice.setId === setId)?.planRides ?? [];
    },
    choose: (setId, planRides) =>
      update((ledger) => {
        const others = ledger.replacing.filter((choice) => choice.setId !== setId);
        const chosen = planRides.length === 0 ? [] : [{ setId, planRides: [...planRides] }];
        return { ...ledger, replacing: [...others, ...chosen] };
      }),
    sent: (setId, workouts, decided) =>
      update((before) => {
        const planRides = before.replacing.find((choice) => choice.setId === setId)?.planRides;
        let after = workouts.reduce(
          (ledger, workout) => remembered(ledger, workout, planRides ?? []),
          before,
        );
        if (decided && planRides !== undefined)
          after = { ...after, replacing: after.replacing.filter((choice) => choice.setId !== setId) };
        return after;
      }),
    keep: (workout, version) =>
      update((ledger) => {
        const kept = {
          changeId: `kept:${workout.id}:${ledger.sent.length}`,
          externalId: workout.externalId,
          eventId: workout.id,
          version,
          replaces: null,
        };
        return { ...ledger, sent: [...ledger.sent, kept] };
      }),
    forget: (workout) =>
      update((ledger) => ({
        ...ledger,
        sent: ledger.sent.filter((entry) => !sameWorkout(entry, workout)),
      })),
  };
  ledgers.set(path, ledger);
  return ledger;
}
