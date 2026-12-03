import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { isoDay, minutesOf, rideKey } from "./calendar-app.js";
import { launchDesktopFixture, type RunningDesktopFixture } from "./desktop-fixture.js";
import { createMemoryPlanCalendar } from "./plan-calendar-fake.js";
import { PlanCreationBackend } from "./plan-creation-backend.js";
import {
  createPlanInspectionFixtureScript,
  inspectionAthleteState,
  PLAN_CURRENT_INSPECTION_FIXTURE,
  TRAINING_CURRENT_INSPECTION_FIXTURE,
  TRAINING_INCOMPLETE_INSPECTION_FIXTURE,
  TRAINING_LIMITED_INSPECTION_FIXTURE,
  TRAINING_NO_POWER_INSPECTION_FIXTURE,
  TRAINING_STALE_INSPECTION_FIXTURE,
} from "./plan-inspection-live.js";

const token = "s".repeat(43);
const seedDay = "1998-01-05";
const WIDTH = 1280;
const HEIGHT = 860;

type Prepare = (backend: PlanCreationBackend) => Promise<string>;

interface CalendarState {
  readonly kind: "calendar";
  readonly description: string;
  readonly view: "calendar" | "activity-review";
  readonly prepare: Prepare;
  readonly reveal?: (page: Page) => Promise<void>;
}

async function openFtpProposal(page: Page): Promise<void> {
  await page.locator("[data-ride-ftp]").getByRole("button", { name: "FTP history" }).click();
  await page
    .getByRole("complementary", { name: "FTP" })
    .getByRole("region", { name: "The coach’s FTP proposal" })
    .waitFor({ state: "visible", timeout: 30_000 });
}

interface InspectionState {
  readonly kind: "inspection";
  readonly description: string;
  readonly fixture: string;
}

async function planWorkouts(backend: PlanCreationBackend, planId: string) {
  return (await backend.physicalWorkouts(planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey);
}

async function activePlan(backend: PlanCreationBackend, goal: "fitness" | "event" = "fitness") {
  const seed = await backend.seedActiveTraining({ goal });
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workouts = await planWorkouts(backend, seed.planId);
  const first = workouts[0];
  if (first === undefined) throw new TypeError("Training Plan has no workouts");
  return { planId: seed.planId, workouts, first };
}

const runningPlan: Prepare = async (backend) => {
  const { planId, workouts, first } = await activePlan(backend);
  const today = addCivilDays(first.dateKey, 9);
  backend.setCivilDate(isoDay(today));
  const [asPlanned, differently, asked] = workouts.filter((workout) => workout.dateKey < today);
  const rides = [
    { workout: asPlanned, decision: "confirmed" as const, ratio: 1.02 },
    { workout: differently, decision: "confirmed" as const, ratio: 0.7 },
    { workout: asked, decision: "suggested" as const, ratio: 0.9 },
  ];
  for (const [index, ride] of rides.entries()) {
    if (ride.workout === undefined) continue;
    const seconds = Math.round(minutesOf(ride.workout.structureJson) * 60 * ride.ratio);
    await backend.seedCalendarRide({
      key: rideKey(index + 1),
      dateKey: ride.workout.dateKey,
      name: "Synthetic road ride",
      movingS: seconds,
      distanceM: seconds * 8,
      match: { planId, planWorkoutId: ride.workout.id, decision: ride.decision },
    });
  }
  const restDay = [0, 1, 2, 3, 4, 5, 6]
    .map((offset) => addCivilDays(first.dateKey, offset))
    .find((dateKey) => workouts.every((workout) => workout.dateKey !== dateKey));
  if (restDay !== undefined) {
    await backend.seedCalendarRide({
      key: rideKey(9),
      dateKey: restDay,
      name: "Synthetic café ride",
      movingS: 3_300,
      distanceM: 24_000,
    });
  }
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  await backend.calendarRun();
  return isoDay(today);
};

const suggestedMatch: Prepare = async (backend) => {
  const { planId, first } = await activePlan(backend);
  const today = addCivilDays(first.dateKey, 21);
  backend.setCivilDate(isoDay(today));
  const seconds = Math.round(minutesOf(first.structureJson) * 60);
  await backend.seedCalendarRide({
    key: rideKey(1),
    dateKey: first.dateKey,
    name: "Synthetic road ride",
    movingS: seconds,
    distanceM: seconds * 7,
    match: { planId, planWorkoutId: first.id, decision: "suggested" },
  });
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return isoDay(today);
};

const verdictRide: Prepare = async (backend) => {
  const { planId, first } = await activePlan(backend);
  const today = addCivilDays(first.dateKey, 21);
  backend.setCivilDate(isoDay(today));
  backend.setSyncClock(Date.parse(`${isoDay(today)}T10:22:00Z`));
  const seconds = Math.round(minutesOf(first.structureJson) * 60);
  await backend.seedCalendarRide({
    key: rideKey(2),
    dateKey: first.dateKey,
    name: "Synthetic threshold ride",
    movingS: seconds,
    distanceM: seconds * 7,
    averageWatts: 214,
    icu: {
      streams: {
        time: Array.from({ length: seconds }, (_, at) => at),
        watts: Array.from({ length: seconds }, () => 214),
      },
    },
    match: { planId, planWorkoutId: first.id, decision: "confirmed" },
  });
  backend.verdictReplies.push(
    "Steady from the first minute to the last, and the work matched the Plan.",
    "With heavy legs after Tuesday, holding the targets was the right call.",
  );
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return isoDay(today);
};

const ftpDrift: Prepare = async (backend) => {
  await activePlan(backend);
  const today = 19980301;
  backend.setCivilDate(isoDay(today));
  await backend.seedCalendarRide({
    key: rideKey(1),
    dateKey: addCivilDays(today, -1),
    name: "Synthetic road ride",
    movingS: 3_600,
    distanceM: 28_000,
  });
  backend.icuFtp.settings = {
    id: 77,
    ftp: 268,
    indoorFtp: null,
    updated: `${isoDay(addCivilDays(today, -60))}T08:00:00.120+00:00`,
  };
  await backend.syncFtp();
  await backend.landIcuEstimates(
    Array.from({ length: 14 }, (_, offset) => addCivilDays(today, -offset)),
    291,
  );
  backend.icuFtp.settings = {
    id: 77,
    ftp: 282,
    indoorFtp: null,
    updated: `${isoDay(addCivilDays(today, -20))}T18:02:00.345+00:00`,
  };
  await backend.syncFtp();
  return isoDay(today);
};

function isEventWorkout(structureJson: string): boolean {
  const structure: unknown = JSON.parse(structureJson);
  return (
    structure !== null &&
    typeof structure === "object" &&
    "kind" in structure &&
    structure.kind === "event"
  );
}

const raceDay: Prepare = async (backend) => {
  const { workouts } = await activePlan(backend, "event");
  const race = workouts.find((workout) => isEventWorkout(workout.structureJson));
  const day = race?.dateKey ?? workouts.at(-1)?.dateKey;
  if (day === undefined) throw new TypeError("Training Plan has no race day");
  backend.setCivilDate(isoDay(day));
  return isoDay(day);
};

const noPlan: Prepare = async (backend) => {
  await backend.seedLibrary({ creation: false, active: false, closed: false });
  const today = 19980301;
  backend.setCivilDate(isoDay(today));
  for (const [index, offset] of [-1, -3, -6].entries()) {
    await backend.seedCalendarRide({
      key: rideKey(index + 1),
      dateKey: addCivilDays(today, offset),
      name: "Synthetic road ride",
      movingS: 3_600,
      distanceM: 30_000,
    });
  }
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return isoDay(today);
};

export const FIXTURE_STATES: Readonly<Record<string, CalendarState | InspectionState>> = {
  "plan-running": {
    kind: "calendar",
    view: "calendar",
    description:
      "Calendar week 2 of a running Plan: done as planned, done differently, Is this it?, missed, extra",
    prepare: runningPlan,
  },
  "ride-match-suggested": {
    kind: "calendar",
    view: "activity-review",
    description:
      "Activity review: a ride suggested for a Plan workout, waiting for Yes / No / another day",
    prepare: suggestedMatch,
  },
  "ride-verdict": {
    kind: "calendar",
    view: "activity-review",
    description:
      "Activity review: a confirmed threshold ride; opening it writes a scripted coach verdict",
    prepare: verdictRide,
  },
  "ftp-drift-proposal": {
    kind: "calendar",
    view: "activity-review",
    description:
      "FTP history: 14 days of eFTP 291 W over FTP 282 W, the coach proposes 288 W (fake intervals.icu)",
    prepare: ftpDrift,
    reveal: openFtpProposal,
  },
  "race-day": {
    kind: "calendar",
    view: "calendar",
    description: "Calendar on race day of an event Plan (race card, race workout sheet)",
    prepare: raceDay,
  },
  "no-plan": {
    kind: "calendar",
    view: "calendar",
    description: "Calendar with no Plan yet, rides listed by date, Start a Plan in Chat",
    prepare: noPlan,
  },
  "inspection-plan-current": {
    kind: "inspection",
    description: "scripted renderer-only Chat with two past turns and a current Plan context",
    fixture: PLAN_CURRENT_INSPECTION_FIXTURE,
  },
  "inspection-training-current": {
    kind: "inspection",
    description: "scripted renderer-only training context, current",
    fixture: TRAINING_CURRENT_INSPECTION_FIXTURE,
  },
  "inspection-training-no-power": {
    kind: "inspection",
    description: "scripted renderer-only training context, rides without power",
    fixture: TRAINING_NO_POWER_INSPECTION_FIXTURE,
  },
  "inspection-training-limited": {
    kind: "inspection",
    description: "scripted renderer-only training context, limited history",
    fixture: TRAINING_LIMITED_INSPECTION_FIXTURE,
  },
  "inspection-training-incomplete": {
    kind: "inspection",
    description: "scripted renderer-only training context, incomplete sync",
    fixture: TRAINING_INCOMPLETE_INSPECTION_FIXTURE,
  },
  "inspection-training-stale": {
    kind: "inspection",
    description: "scripted renderer-only training context, stale sync",
    fixture: TRAINING_STALE_INSPECTION_FIXTURE,
  },
};

export interface RunningFixtureState {
  readonly cdpUrl: string;
  readonly browser: Browser;
  readonly page: Page;
  readonly fixture: RunningDesktopFixture;
  close(): Promise<void>;
}

async function rendererPage(browser: Browser): Promise<Page> {
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => candidate.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new TypeError("the fixture renderer is unavailable");
  await page.waitForSelector("[data-shell][data-onboarding='settled']", { timeout: 30_000 });
  return page;
}

async function connect(fixture: RunningDesktopFixture, today: string | null) {
  await fixture.setViewport(WIDTH, HEIGHT);
  const browser = await chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  try {
    const page = await rendererPage(browser);
    if (today !== null) await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
    return { browser, page };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

function fixtureInput(script: PlanCreationBackend["script"], hidden: boolean, scratchRoot: string) {
  return {
    script,
    token,
    width: WIDTH,
    height: HEIGHT,
    colorScheme: "light" as const,
    reducedMotion: true,
    hidden,
    routeChatAttachmentComposer: true,
    scratchRoot,
  };
}

async function launchInspection(state: InspectionState, hidden: boolean, scratch: string) {
  const fixture = await launchDesktopFixture(
    fixtureInput(
      createPlanInspectionFixtureScript(inspectionAthleteState(state.fixture)),
      hidden,
      scratch,
    ),
  );
  try {
    const { browser, page } = await connect(fixture, null);
    return {
      cdpUrl: fixture.remoteDebuggingUrl,
      browser,
      page,
      fixture,
      async close() {
        try {
          await browser.close();
        } finally {
          await fixture.close();
        }
      },
    };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

async function launchCalendar(state: CalendarState, hidden: boolean, scratch: string) {
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
    calendar: createMemoryPlanCalendar(),
    calendarConnected: true,
    waitForApprove: false,
    keepsDraftText: true,
  });
  let fixture: RunningDesktopFixture | undefined;
  try {
    backend.setCivilDate(seedDay);
    await backend.open();
    const today = await state.prepare(backend);
    fixture = await launchDesktopFixture(fixtureInput(backend.script, hidden, scratch));
    const running = fixture;
    const { browser, page } = await connect(running, today);
    return {
      cdpUrl: running.remoteDebuggingUrl,
      browser,
      page,
      fixture: running,
      async close() {
        try {
          await browser.close();
          await running.close();
        } finally {
          await backend.close();
        }
      },
    };
  } catch (error) {
    try {
      await fixture?.close();
    } finally {
      await backend.close();
    }
    throw error;
  }
}

export async function launchFixtureState(input: {
  readonly name: string;
  readonly hidden: boolean;
  readonly scratchRoot: string;
}): Promise<RunningFixtureState> {
  const state = FIXTURE_STATES[input.name];
  if (state === undefined) {
    throw new TypeError(
      `unknown fixture state ${input.name}; known: ${Object.keys(FIXTURE_STATES).join(", ")}`,
    );
  }
  const scratch = await mkdtemp(join(input.scratchRoot, "fixture-"));
  try {
    const running =
      state.kind === "calendar"
        ? await launchCalendar(state, input.hidden, scratch)
        : await launchInspection(state, input.hidden, scratch);
    return {
      ...running,
      async close() {
        try {
          await running.close();
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}
