import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { createNodeImportRuntime } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { framedFit } from "../../../../packages/coach/tests/helpers/fit-file.js";
import { mapActivityLanding } from "../../../../packages/sync-intervals-icu/src/landing.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type RealCoachApp, type StubReply } from "../helpers/real-coach-app.js";
import { signInToIntervals, WorkoutCalendarFake } from "../helpers/workout-calendar-fake.js";

const FIT_EPOCH_S = 631_065_600;
const ENUM = 0x00;
const UINT8 = 0x02;
const UINT16 = 0x84;
const UINT32 = 0x86;
const UINT32Z = 0x8c;
const HEAD_UNIT_MAKER = 32;
const INTERVALS_ICU_MAKER = 255;

interface Field {
  readonly number: number;
  readonly size: 1 | 2 | 4;
  readonly baseType: number;
  readonly value: number;
}

interface Message {
  readonly global: number;
  readonly fields: readonly Field[];
}

interface Stretch {
  readonly seconds: number;
  readonly meters: number;
  readonly averagePowerW: number;
  readonly maxPowerW: number;
  readonly averageHeartRateBpm: number;
  readonly maxHeartRateBpm: number;
}

const RIDE_ID = "i1998033";
const START = "1998-03-31T06:00:00Z";
const START_S = Date.parse(START) / 1_000;
const DEVICE_LAPS: readonly Stretch[] = [
  {
    seconds: 600,
    meters: 4_800,
    averagePowerW: 142,
    maxPowerW: 198,
    averageHeartRateBpm: 118,
    maxHeartRateBpm: 131,
  },
  {
    seconds: 1_200,
    meters: 12_400,
    averagePowerW: 263,
    maxPowerW: 311,
    averageHeartRateBpm: 157,
    maxHeartRateBpm: 166,
  },
  {
    seconds: 600,
    meters: 4_300,
    averagePowerW: 121,
    maxPowerW: 176,
    averageHeartRateBpm: 129,
    maxHeartRateBpm: 158,
  },
];
const ICU_INTERVALS: readonly (Stretch & { readonly type: "WORK" | "RECOVERY" })[] = [
  {
    type: "RECOVERY",
    seconds: 590,
    meters: 4_720,
    averagePowerW: 141,
    maxPowerW: 198,
    averageHeartRateBpm: 117,
    maxHeartRateBpm: 130,
  },
  {
    type: "WORK",
    seconds: 1_215,
    meters: 12_560,
    averagePowerW: 262,
    maxPowerW: 311,
    averageHeartRateBpm: 156,
    maxHeartRateBpm: 166,
  },
  {
    type: "RECOVERY",
    seconds: 595,
    meters: 4_220,
    averagePowerW: 120,
    maxPowerW: 175,
    averageHeartRateBpm: 128,
    maxHeartRateBpm: 158,
  },
];
const RIDE_S = DEVICE_LAPS.reduce((total, lap) => total + lap.seconds, 0);
const RIDE_M = DEVICE_LAPS.reduce((total, lap) => total + lap.meters, 0);

const INTERVALS_ACTIVITY = {
  id: RIDE_ID,
  name: "Sweet spot 1 x 20",
  type: "Ride",
  source: "WAHOO",
  file_type: "fit",
  device_name: "WAHOO ELEMNT BOLT",
  start_date: START,
  start_date_local: START.replace("Z", ""),
  moving_time: RIDE_S,
  elapsed_time: RIDE_S,
  distance: RIDE_M,
  device_watts: true,
  has_heartrate: true,
  icu_lap_count: DEVICE_LAPS.length,
  icu_training_load: 44,
  icu_ftp: 280,
  icu_average_watts: 197,
  icu_weighted_avg_watts: 219,
  average_heartrate: 140,
};

function startOf(stretches: readonly Stretch[], index: number): number {
  return stretches.slice(0, index).reduce((total, stretch) => total + stretch.seconds, 0);
}

const INTERVALS_ANSWER = {
  id: RIDE_ID,
  icu_intervals: ICU_INTERVALS.map((interval, index) => ({
    id: index + 1,
    type: interval.type,
    start_index: startOf(ICU_INTERVALS, index),
    end_index: startOf(ICU_INTERVALS, index + 1),
    start_time: startOf(ICU_INTERVALS, index),
    end_time: startOf(ICU_INTERVALS, index + 1),
    elapsed_time: interval.seconds,
    moving_time: interval.seconds,
    distance: interval.meters,
    average_watts: interval.averagePowerW,
    max_watts: interval.maxPowerW,
    average_heartrate: interval.averageHeartRateBpm,
    max_heartrate: interval.maxHeartRateBpm,
  })),
  icu_groups: [],
};

function littleEndian(value: number, size: number): number[] {
  return Array.from({ length: size }, (_, index) => Math.floor(value / 256 ** index) % 256);
}

function fitTime(epochS: number, number = 253): Field {
  return { number, size: 4, baseType: UINT32, value: epochS - FIT_EPOCH_S };
}

function encoded(message: Message): number[] {
  const definition = [0x40, 0, 0, ...littleEndian(message.global, 2), message.fields.length];
  for (const field of message.fields) definition.push(field.number, field.size, field.baseType);
  const data = [0x00];
  for (const field of message.fields) data.push(...littleEndian(field.value, field.size));
  return [...definition, ...data];
}

function rideFit(maker: number, laps: readonly Stretch[]): Uint8Array<ArrayBuffer> {
  const messages: Message[] = [
    {
      global: 0,
      fields: [
        { number: 0, size: 1, baseType: ENUM, value: 4 },
        { number: 1, size: 2, baseType: UINT16, value: maker },
        { number: 3, size: 4, baseType: UINT32Z, value: 90_499 },
        fitTime(START_S, 4),
      ],
    },
  ];
  let lapStartS = START_S;
  for (const lap of laps) {
    for (let offsetS = 0; offsetS < lap.seconds; offsetS += 10) {
      messages.push({
        global: 20,
        fields: [
          fitTime(lapStartS + offsetS),
          { number: 3, size: 1, baseType: UINT8, value: lap.averageHeartRateBpm },
          { number: 7, size: 2, baseType: UINT16, value: lap.averagePowerW },
        ],
      });
    }
    messages.push({
      global: 19,
      fields: [
        fitTime(lapStartS + lap.seconds),
        fitTime(lapStartS, 2),
        { number: 7, size: 4, baseType: UINT32, value: lap.seconds * 1_000 },
        { number: 8, size: 4, baseType: UINT32, value: lap.seconds * 1_000 },
        { number: 9, size: 4, baseType: UINT32, value: lap.meters * 100 },
        { number: 15, size: 1, baseType: UINT8, value: lap.averageHeartRateBpm },
        { number: 16, size: 1, baseType: UINT8, value: lap.maxHeartRateBpm },
        { number: 19, size: 2, baseType: UINT16, value: lap.averagePowerW },
        { number: 20, size: 2, baseType: UINT16, value: lap.maxPowerW },
      ],
    });
    lapStartS += lap.seconds;
  }
  const endS = START_S + RIDE_S;
  messages.push(
    {
      global: 18,
      fields: [
        fitTime(endS),
        fitTime(START_S, 2),
        { number: 7, size: 4, baseType: UINT32, value: RIDE_S * 1_000 },
        { number: 8, size: 4, baseType: UINT32, value: RIDE_S * 1_000 },
        { number: 9, size: 4, baseType: UINT32, value: RIDE_M * 100 },
        { number: 5, size: 1, baseType: ENUM, value: 2 },
        { number: 6, size: 1, baseType: ENUM, value: 0 },
        { number: 25, size: 2, baseType: UINT16, value: 0 },
        { number: 26, size: 2, baseType: UINT16, value: laps.length },
      ],
    },
    {
      global: 34,
      fields: [
        fitTime(endS),
        { number: 1, size: 2, baseType: UINT16, value: 1 },
        { number: 5, size: 4, baseType: UINT32, value: endS + 3_600 - FIT_EPOCH_S },
      ],
    },
  );
  return framedFit(new Uint8Array(messages.flatMap(encoded)));
}

const HEAD_UNIT_FILE = rideFit(HEAD_UNIT_MAKER, DEVICE_LAPS);
const SYNCED_FILE = rideFit(INTERVALS_ICU_MAKER, ICU_INTERVALS);

async function landRideSyncedFromIntervals(athleteHome: string): Promise<void> {
  const storeDir = join(athleteHome, "store");
  await mkdir(storeDir, { recursive: true, mode: 0o700 });
  const store = openSqliteStorage(join(storeDir, "store.db"));
  try {
    await runMigrations(store, MIGRATIONS);
    const node = createNodeImportRuntime({ archiveDir: join(athleteHome, "archive"), store });
    const archiveInstant = { epochSeconds: START_S };
    const snapshot = await node.archive.writeSnapshot(INTERVALS_ACTIVITY, archiveInstant);
    await node.importBatchWithReport({
      files: [],
      platform_records: [
        await mapActivityLanding({
          normalized: INTERVALS_ACTIVITY,
          archiveInstant,
          archive: snapshot,
        }),
      ],
    });
    const file = await node.archive.writeArtifact(SYNCED_FILE, "fit", archiveInstant);
    await node.importBatchWithReport({
      files: [
        {
          input_path: `intervals-icu/${RIDE_ID}.fit`,
          ext: "fit",
          bytes: SYNCED_FILE,
          source_evidence: {
            container: null,
            entry: {
              source: "intervals-icu",
              lane: "bulk-fit",
              externalId: RIDE_ID,
              artifactKind: "raw_file",
              archiveAddress: file.address,
              archiveRelPath: file.relPath,
              archiveEpochSeconds: START_S,
            },
          },
        },
      ],
      platform_records: [],
    });
  } finally {
    await store.close();
  }
}

interface ChatMessage {
  readonly role: string;
  readonly content: unknown;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly {
    readonly id: string;
    readonly function: { readonly name: string };
  }[];
}

function messagesOf(body: string): readonly ChatMessage[] {
  return (JSON.parse(body) as { messages: ChatMessage[] }).messages;
}

function toolResult(body: string, tool: string): unknown {
  const messages = messagesOf(body);
  const call = messages
    .flatMap((message) => message.tool_calls ?? [])
    .filter((entry) => entry.function.name === tool)
    .at(-1);
  const answer = messages.find(
    (message) => message.role === "tool" && message.tool_call_id === call?.id,
  );
  if (answer === undefined) throw new Error(`the model was never given a ${tool} result`);
  return typeof answer.content === "string" ? JSON.parse(answer.content) : answer.content;
}

const ASK = "Show me power and heart rate for each lap of my 31 March 1998 ride.";
const ASK_AGAIN = "Show me the laps of my 31 March 1998 ride once more.";
const SAID = "Here is what the lap data holds.";

function turn(): ((body: string) => StubReply)[] {
  return [
    () => ({
      toolCalls: [
        {
          name: "intervals_fetch_activities",
          arguments: { oldest: "1998-03-30", newest: "1998-04-01" },
        },
      ],
    }),
    (body) => {
      const listed = JSON.stringify(toolResult(body, "intervals_fetch_activities"));
      const activityId = /"id":"([0-9a-f]{64})"/u.exec(listed)?.[1];
      if (activityId === undefined) throw new Error(`no ride in the list: ${listed}`);
      return { toolCalls: [{ name: "intervals_fetch_activity", arguments: { activityId } }] };
    },
    () => SAID,
  ];
}

let calendar: WorkoutCalendarFake;
let script: ((body: string) => StubReply)[] = [];

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) =>
    (body.includes(ASK) || body.includes(ASK_AGAIN) ? script.shift()?.(body) : undefined) ??
    "Noted.",
  prepareHome: async (home) => {
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    calendar.serve(/^\/api\/v1\/athlete\/[^/]+\/activities$/u, (url) => {
      const day = START.slice(0, 10);
      const oldest = (url.searchParams.get("oldest") ?? "").slice(0, 10);
      const newest = (url.searchParams.get("newest") ?? "9999").slice(0, 10);
      return day >= oldest && day <= newest ? [INTERVALS_ACTIVITY] : [];
    });
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE_ID}$`, "u"), () => INTERVALS_ACTIVITY);
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE_ID}/file$`, "u"), () => HEAD_UNIT_FILE);
    calendar.serve(
      new RegExp(`^/api/v1/activity/${RIDE_ID}/intervals$`, "u"),
      () => INTERVALS_ANSWER,
    );
    await landRideSyncedFromIntervals(home);
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  script = [];
  await calendar.stop();
});

interface Table {
  readonly source?: string;
  readonly columns?: readonly string[];
  readonly rows?: readonly (readonly unknown[])[];
  readonly unavailable?: string;
}

async function whatTheCoachIsGiven(
  app: RealCoachApp,
  ask: string,
): Promise<{ readonly laps?: Table; readonly intervals?: Table }> {
  script = turn();
  const chat = newChatPage(app.page);
  const answered = await chat.coachMessages.filter({ hasText: SAID }).count();
  await chat.say(ask);
  await expect(chat.coachMessages.filter({ hasText: SAID })).toHaveCount(answered + 1, {
    timeout: 30_000,
  });
  const lastTurn = app.provider.requests
    .filter((request) => request.stream && request.body.includes('"intervals_fetch_activity"'))
    .at(-1);
  if (lastTurn === undefined) throw new Error("the model never received the activity result");
  const given = toolResult(lastTurn.body, "intervals_fetch_activity") as {
    readonly data: { readonly laps?: Table; readonly intervals?: Table };
  };
  return given.data;
}

function downloads(kind: "file" | "intervals"): number {
  return calendar.asked.filter((path) => path === `/api/v1/activity/${RIDE_ID}/${kind}`).length;
}

const FILE_COLUMNS = [
  "n",
  "startOffsetS",
  "elapsedS",
  "timerS",
  "distanceM",
  "avgPowerW",
  "maxPowerW",
  "avgHeartRateBpm",
  "maxHeartRateBpm",
];

function fileRows(stretches: readonly Stretch[]): unknown[][] {
  return stretches.map((stretch, index) => [
    index + 1,
    startOf(stretches, index),
    stretch.seconds,
    stretch.seconds,
    stretch.meters,
    stretch.averagePowerW,
    stretch.maxPowerW,
    stretch.averageHeartRateBpm,
    stretch.maxHeartRateBpm,
  ]);
}

test("the coach is given power and heart rate for each lap and each interval of a ride synced from intervals.icu", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const given = await whatTheCoachIsGiven(app, ASK);
  await app.page.screenshot({ path: testInfo.outputPath("chat.png") });

  expect(given.laps, "the laps are the head unit's own, with its numbers").toEqual({
    source: "original ride file from the recording device",
    columns: FILE_COLUMNS,
    rows: fileRows(DEVICE_LAPS),
  });
  expect(given.intervals, "the intervals are intervals.icu's own, with its numbers").toEqual({
    source: "intervals.icu intervals",
    columns: [
      "n",
      "startOffsetS",
      "elapsedS",
      "movingS",
      "type",
      "distanceM",
      "avgPowerW",
      "maxPowerW",
      "avgHeartRateBpm",
      "maxHeartRateBpm",
    ],
    rows: ICU_INTERVALS.map((interval, index) => [
      index + 1,
      startOf(ICU_INTERVALS, index),
      interval.seconds,
      interval.seconds,
      interval.type,
      interval.meters,
      interval.averagePowerW,
      interval.maxPowerW,
      interval.averageHeartRateBpm,
      interval.maxHeartRateBpm,
    ]),
  });
  expect(downloads("file"), "the original file was downloaded once").toBe(1);
  expect(downloads("intervals"), "the intervals were downloaded once").toBe(1);

  const again = await whatTheCoachIsGiven(app, ASK_AGAIN);

  expect(again, "the second answer is the same").toEqual(given);
  expect(downloads("file"), "the stored laps answered the second question").toBe(1);
  expect(downloads("intervals"), "the stored intervals answered the second question").toBe(1);
});

test("without intervals.icu, the coach is still given each interval's power and heart rate from the synced ride file", async ({
  app,
}) => {
  await app.onboard();

  const given = await whatTheCoachIsGiven(app, ASK);

  expect(given.intervals).toEqual({
    source: "intervals.icu intervals, from the synced ride file",
    columns: FILE_COLUMNS,
    rows: fileRows(ICU_INTERVALS),
  });
  expect(given.laps).toEqual({ unavailable: "not read yet: offline or the download failed" });
  expect(downloads("file") + downloads("intervals")).toBe(0);
});
