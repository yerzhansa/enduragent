import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { addCivilDays } from "@enduragent/engine/sport";
import type { IntervalsClient } from "intervals-icu-api";
import { makeChatClient } from "../../packages/core/src/reference/sync/intervals-client-factory.js";
import { creationInput, write } from "../../packages/core/src/workout-change-sets/calendar.js";
import type { Change } from "../../packages/core/src/workout-change-sets/record.js";

const HELP = `Does intervals.icu keep one workout when the app writes it two times with one uid?

  INTERVALS_API_KEY=<key> pnpm exec tsx tools/live-checks/workout-duplicate.ts --write

It makes one test workout 300 days from today, two times: first one write after the other, then both
writes at the same moment. It deletes each test workout. It prints no key and no account.
Without --write it sends nothing.`;

const NAME = "Enduragent test workout, safe to delete";
type Addition = Extract<Change, { kind: "add" }>;
type Round = "in turn" | "at the same moment";

export interface RoundResult {
  readonly round: Round;
  readonly writes: readonly string[];
  readonly events: number;
  readonly keptUid: boolean;
  readonly keptExternalId: boolean;
  readonly filledIn: readonly string[];
  readonly changed: readonly string[];
  readonly deleted: boolean;
}

function testWorkout(date: string): Addition {
  const id = randomUUID();
  return {
    kind: "add",
    id,
    recoveryIdentity: `enduragent-live-check:${id}`,
    prepared: {
      kind: "add",
      sport: "cycling",
      date,
      name: NAME,
      durationSeconds: 2_700,
      description: "- 10m 100w\n- 30m 150w\n- 5m 90w",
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
    ({ uid, externalId }) =>
      uid === change.recoveryIdentity || externalId === change.recoveryIdentity,
  );
}

async function removeAll(client: IntervalsClient, change: Addition): Promise<boolean> {
  for (const { id } of await eventsOf(client, change)) await client.events.delete(id);
  return (await eventsOf(client, change)).length === 0;
}

async function tryRound(
  client: IntervalsClient,
  round: Round,
  date: string,
  settleMs: number,
): Promise<RoundResult> {
  const change = testWorkout(date);
  const send = async () => (await write(client, change, { fixedUid: true })).kind;
  let found: Awaited<ReturnType<typeof eventsOf>> = [];
  let writes: string[] = [];
  let deleted = false;
  try {
    writes =
      round === "in turn" ? [await send(), await send()] : await Promise.all([send(), send()]);
    await wait(settleMs);
    found = await eventsOf(client, change);
  } finally {
    deleted = await removeAll(client, change).catch(() => false);
  }
  const [event] = found;
  const sent: Readonly<Record<string, unknown>> = { ...creationInput(change) };
  const got: Readonly<Record<string, unknown>> = { ...event };
  return {
    round,
    writes,
    events: found.length,
    keptUid: event?.uid === change.recoveryIdentity,
    keptExternalId: event?.externalId === change.recoveryIdentity,
    filledIn: ["movingTime", "icuTrainingLoad", "workoutDoc", "description"].filter(
      (field) => sent[field] === undefined && (got[field] ?? null) !== null,
    ),
    changed: Object.keys(sent).filter(
      (field) => event !== undefined && JSON.stringify(got[field]) !== JSON.stringify(sent[field]),
    ),
    deleted,
  };
}

export async function checkWorkoutDuplicate(input: {
  readonly args: readonly string[];
  readonly apiKey: string | undefined;
  readonly today: string;
  readonly print: (line: string) => void;
  readonly fetch?: typeof globalThis.fetch;
  readonly settleMs?: number;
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
  let passed = true;
  for (const round of ["in turn", "at the same moment"] as const) {
    try {
      const result = await tryRound(client, round, date, input.settleMs ?? 5_000);
      input.print(JSON.stringify(result));
      if (!result.deleted) input.print(`Delete "${NAME}" on ${date} by hand.`);
      passed &&= result.events === 1 && result.deleted && result.writes[0] === "confirmed";
    } catch (error) {
      input.print(`${round}: ${error instanceof Error ? error.message : "failed"}`);
      input.print(`Look for "${NAME}" on ${date}, and delete it by hand.`);
      passed = false;
    }
  }
  input.print(passed ? "PASS: one workout after two writes." : "FAIL");
  return passed ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await checkWorkoutDuplicate({
    args: process.argv.slice(2),
    apiKey: process.env.INTERVALS_API_KEY,
    today: new Date().toISOString().slice(0, 10),
    print: (line) => process.stdout.write(`${line}\n`),
  });
}
