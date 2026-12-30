import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type RealCoachApp, type StubReply } from "../helpers/real-coach-app.js";
import {
  HEAD_UNIT_MAKER,
  INTERVALS_ICU_MAKER,
  intervalsActivity,
  intervalsAnswer,
  landRideSyncedFromIntervals,
  rideFit,
  startOf,
  type IntervalStretch,
  type Stretch,
} from "../helpers/ride-laps-fixture.js";
import { signInToIntervals, WorkoutCalendarFake } from "../helpers/workout-calendar-fake.js";

const RIDE = { id: "i1998033", start: "1998-03-31T06:00:00Z", name: "Sweet spot 1 x 20" };
const RIDE_ID = RIDE.id;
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
const ICU_INTERVALS: readonly IntervalStretch[] = [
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
const INTERVALS_ACTIVITY = intervalsActivity(RIDE, DEVICE_LAPS);
const INTERVALS_ANSWER = intervalsAnswer(RIDE, ICU_INTERVALS);
const HEAD_UNIT_FILE = rideFit(RIDE, HEAD_UNIT_MAKER, DEVICE_LAPS);
const SYNCED_FILE = rideFit(RIDE, INTERVALS_ICU_MAKER, ICU_INTERVALS);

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
      const day = RIDE.start.slice(0, 10);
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
    await landRideSyncedFromIntervals(home, INTERVALS_ACTIVITY, SYNCED_FILE);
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
