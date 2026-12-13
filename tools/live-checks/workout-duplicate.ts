import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { addCivilDays } from "@enduragent/engine/sport";
import {
  serializeIntervalsWorkoutSteps,
  type IntervalsWorkoutSteps,
} from "@enduragent/sport-cycling";
import type { IntervalsClient } from "intervals-icu-api";
import { makeChatClient } from "../../packages/core/src/reference/sync/intervals-client-factory.js";
import {
  creationInput,
  desired,
  findEvent,
  lookForWrite,
  readEvent,
  sameSnapshot,
  snapshot,
  updateInput,
  write,
} from "../../packages/core/src/workout-change-sets/calendar.js";
import type { Change } from "../../packages/core/src/workout-change-sets/record.js";

const HELP = `Does intervals.icu keep one workout when the app writes it two times with one uid?

  INTERVALS_API_KEY=<key> node --import tsx tools/live-checks/workout-duplicate.ts --write

It makes one test workout 300 days from today, two times: first one write after the other, then both
writes at the same moment. Then it makes one more and changes its steps. It passes only if
intervals.icu confirms every write, and if each workout is there once, keeps its uid and its external
id, is found by the look of the app, reads the same two times, and is "not found" after it is deleted.
It deletes each test workout, also after Ctrl+C or when the terminal closes. It prints no key and no
account.
Without --write it sends nothing.`;

const NAME = "Enduragent test workout, safe to delete";
type Addition = Extract<Change, { kind: "add" }>;
type Edit = Extract<Change, { kind: "edit" }>;
type Round = "in turn" | "at the same moment" | "then changed";

export interface RoundResult {
  readonly round: Round;
  readonly writes: readonly string[];
  readonly events: number;
  readonly foundByTheApp: boolean;
  readonly keptUid: boolean;
  readonly keptExternalId: boolean;
  readonly filledIn: readonly string[];
  readonly changed: readonly string[];
  readonly staysTheSame: boolean;
  readonly deleted: boolean;
  readonly readsAsNotFound: boolean;
}

function steps(hard: number, times: number): IntervalsWorkoutSteps {
  const minutes = (value: number) => ({ value, unit: "minutes" as const });
  const watts = (value: number) => ({ kind: "watts" as const, value });
  return {
    steps: [
      {
        type: "ramp",
        duration: minutes(10),
        power: { kind: "watts", low: 90, high: 100 },
        label: "Warm-up",
      },
      {
        type: "set",
        repeat: times,
        interval: { type: "interval", duration: minutes(4), power: watts(hard), label: "Surge" },
        recovery: { type: "recovery", duration: minutes(6), power: watts(100) },
      },
      { type: "cooldown", duration: minutes(5), power: watts(90) },
    ],
  };
}

function testWorkout(date: string): Addition {
  const id = randomUUID();
  const written = serializeIntervalsWorkoutSteps(steps(150, 3));
  return {
    kind: "add",
    id,
    recoveryIdentity: `enduragent-live-check:${id}`,
    prepared: {
      kind: "add",
      sport: "cycling",
      date,
      name: NAME,
      durationSeconds: written.movingTime,
      description: written.description,
      effort: "150 W",
      structure: null,
      trainingLoad: null,
    },
  };
}

async function eventsOf(client: IntervalsClient, change: Addition) {
  const { date } = change.prepared;
  const response = await client.events.list({ oldest: date, newest: date });
  if (!response.ok) throw new Error(`The calendar did not answer: ${response.error.kind}.`);
  return response.value.filter(
    ({ uid, externalId, name }) =>
      uid === change.recoveryIdentity || externalId === change.recoveryIdentity || name === NAME,
  );
}

async function removeAll(client: IntervalsClient, change: Addition) {
  const events = await eventsOf(client, change);
  for (const { id } of events) await client.events.delete(id);
  const deleted = (await eventsOf(client, change)).length === 0;
  const left = await Promise.all(events.map(({ id }) => findEvent(client, id)));
  return { deleted, readsAsNotFound: left.every((event) => event === undefined) };
}

async function changeSteps(client: IntervalsClient, change: Addition): Promise<Edit> {
  const [event] = await eventsOf(client, change);
  if (event === undefined) throw new Error("The test workout is not in the calendar.");
  const reviewed = snapshot(await readEvent(client, event.id));
  const { movingTime, description } = serializeIntervalsWorkoutSteps(steps(130, 5));
  const patch = { durationSeconds: movingTime, description };
  const edit: Edit = { kind: "edit", id: change.id, reviewed, desired: reviewed, patch };
  return { ...edit, desired: desired(edit, reviewed) };
}

async function tryRound(
  client: IntervalsClient,
  round: Round,
  date: string,
  settle: () => Promise<void>,
): Promise<RoundResult> {
  const change = testWorkout(date);
  const send = async (what: Change = change) =>
    (await write(client, what, { fixedUid: true })).kind;
  let last: Change = change;
  let found: Awaited<ReturnType<typeof eventsOf>> = [];
  let writes: string[] = [];
  let foundByTheApp = false;
  let staysTheSame = false;
  let removed = { deleted: false, readsAsNotFound: false };
  try {
    if (round === "at the same moment") writes = await Promise.all([send(), send()]);
    else {
      writes = [await send()];
      if (round === "then changed") {
        await settle();
        last = await changeSteps(client, change);
      }
      writes.push(await send(last));
    }
    await settle();
    foundByTheApp = (await lookForWrite(client, last)).kind === "found";
    found = await eventsOf(client, change);
    const read = async (id: number) => snapshot(await readEvent(client, id));
    if (found[0] !== undefined) {
      const before = await read(found[0].id);
      await settle();
      staysTheSame = sameSnapshot(before, await read(found[0].id));
    }
  } finally {
    removed = await removeAll(client, change).catch(() => removed);
  }
  const [event] = found;
  const sent: Readonly<Record<string, unknown>> = {
    ...creationInput(change),
    ...(last.kind === "edit" ? updateInput(last) : {}),
  };
  const got: Readonly<Record<string, unknown>> = { ...event };
  return {
    round,
    writes,
    events: found.length,
    foundByTheApp,
    keptUid: event?.uid === change.recoveryIdentity,
    keptExternalId: event?.externalId === change.recoveryIdentity,
    filledIn: ["movingTime", "icuTrainingLoad", "workoutDoc", "description"].filter(
      (field) => sent[field] === undefined && (got[field] ?? null) !== null,
    ),
    changed: Object.keys(sent).filter(
      (field) => event !== undefined && JSON.stringify(got[field]) !== JSON.stringify(sent[field]),
    ),
    staysTheSame,
    ...removed,
  };
}

const isClean = ({ writes, deleted }: RoundResult) =>
  deleted && writes.every((write) => write === "confirmed");

function isGood(result: RoundResult): boolean {
  const { events, keptUid, keptExternalId, foundByTheApp, staysTheSame, readsAsNotFound } = result;
  const isRight = events === 1 && keptUid && keptExternalId && foundByTheApp && staysTheSame;
  return isRight && readsAsNotFound && isClean(result);
}

export async function checkWorkoutDuplicate(input: {
  readonly args: readonly string[];
  readonly apiKey: string | undefined;
  readonly today: string;
  readonly print: (line: string) => void;
  readonly fetch?: typeof globalThis.fetch;
  readonly settleMs?: number;
  readonly signal?: AbortSignal;
}): Promise<number> {
  if (!input.args.includes("--write")) {
    input.print(HELP);
    return 0;
  }
  if (input.apiKey === undefined || input.apiKey.length === 0) {
    input.print("INTERVALS_API_KEY is not set. Nothing was sent.");
    return 1;
  }
  const client = makeChatClient({
    apiKey: input.apiKey,
    athleteId: "0",
    ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
  });
  const date = addCivilDays(input.today, 300);
  const byHand = `Look for "${NAME}" on ${date}, and delete it by hand.`;
  const settle = () => wait(input.settleMs ?? 5_000, undefined, { signal: input.signal });
  const rounds = ["in turn", "at the same moment", "then changed"] as const;
  let good = 0;
  for (const round of rounds) {
    if (input.signal?.aborted) break;
    try {
      const result = await tryRound(client, round, date, settle);
      input.print(JSON.stringify(result));
      if (!isClean(result)) input.print(byHand);
      if (isGood(result)) good += 1;
    } catch (error) {
      input.print(`${round}: ${error instanceof Error ? error.message : "failed"}`);
      input.print(byHand);
    }
  }
  const passed = good === rounds.length;
  input.print(passed ? "PASS: one workout after two writes, with its ids and its change." : "FAIL");
  return passed ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stop = new AbortController();
  const print = (line: string) => void process.stdout.write(`${line}\n`);
  process.stdout.on("error", () => stop.abort());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => {
      print("Stopping. The test workout is deleted first.");
      stop.abort();
    });
  process.exitCode = await checkWorkoutDuplicate({
    args: process.argv.slice(2),
    apiKey: process.env.INTERVALS_API_KEY,
    today: new Date().toISOString().slice(0, 10),
    print,
    signal: stop.signal,
  });
}
