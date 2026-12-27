import {
  PlanCalendarRpcParamsSchema,
  type PlanCalendarRpcParams,
  type PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import type { CalendarMirrorPort } from "@enduragent/engine/calendar";
import {
  createPlanCalendarMirrorRepository,
  createPlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { todayInTZ } from "@enduragent/engine/sport";
import type { CoachCards } from "./coach-timeline/cards.js";
import { changeDetail, keepChange, putBackChange } from "./plan-calendar-changes.js";
import { approveChange } from "./plan-change-kept-edits.js";
import { lifeHappenedTap } from "./life-happened-tap.js";
import type { PlanCalendarEditDeps } from "./plan-calendar-edit.js";
import { planDetails, saveEndChoice } from "./plan-calendar-details.js";
import { moveWorkout } from "./plan-calendar-move.js";
import { saveWorkoutNote } from "./plan-calendar-note.js";
import { readPlanCalendar } from "./plan-calendar-read.js";
import { readRidePlanDetail } from "./plan-calendar-ride-detail.js";
import { readRidePageRows } from "./plan-calendar-ride-rows.js";
import { approveWeeks } from "./plan-calendar-approve.js";
import { createPlanCalendarReview, type RideVerdictModel } from "./plan-calendar-review.js";
import { decideRide, readRides } from "./plan-calendar-rides.js";
import { readFtp, readOneFtp, type OneFtpReadDeps } from "./one-ftp.js";
import { answerFtp } from "./one-ftp-answer.js";
import { createFtpProposalRideReader } from "./one-ftp-ride.js";
import { createRideFtpReader } from "./one-ftp-rides.js";
import type { IcuSportSettingsPort } from "./one-ftp-icu.js";
import { createStoredFtpTestResults, type FtpTestResultSource } from "./one-ftp-tests.js";
import { readPlanWorkoutDescriber } from "./plan-workout-description.js";
import { readStartFtp } from "./plan-start-ftp.js";
import { NO_RIDE_FILE, type RideFilePort } from "./ride-file-icu.js";
import { rideFileLaps } from "./ride-file-laps.js";
import { rideFileStreams } from "./ride-file-streams.js";
import type { RideRows } from "./ride-rows.js";
import { createRideDebriefs } from "./proactive-cards/ride-debrief.js";
import { settledWithin } from "./settled-within.js";

const SEND_AGAIN_WAIT_MS = 20_000;
export const CALENDAR_READ_WAIT_MS = 10_000;

export function dateKeyOfMsIn(timezone: () => string): (ms: number) => number {
  return (ms) => Number(todayInTZ(timezone(), new Date(ms)).replaceAll("-", ""));
}

const NO_ICU_SETTINGS: IcuSportSettingsPort = {
  credentialKind: () => null,
  readRide: () => Promise.reject(new Error("Intervals credentials are required.")),
  writeRideFtp: () => Promise.reject(new Error("Intervals credentials are required.")),
};

export interface PlanCalendarFtpParts {
  readonly icu: IcuSportSettingsPort;
  readonly tests?: FtpTestResultSource;
  readonly athleteId: () => string | null;
}

export interface PlanCalendarOperations {
  "plan.calendar"(request: PlanCalendarRpcParams): Promise<PlanCalendarRpcResult>;
}

export function createPlanCalendarOperations(
  deps: PlanCalendarEditDeps & {
    readonly store: SqlStore & Pick<MigratorStore, "transaction">;
    readonly calendar: { readonly mirror: CalendarMirrorPort; readonly rideFile?: RideFilePort };
    readonly todayDateKey: () => number;
    readonly now: () => number;
    readonly calendarConnected: () => boolean;
    readonly dateKeyOfMs: (ms: number) => number;
    readonly changed: () => Promise<void>;
    readonly drainIdle: () => Promise<void>;
    readonly coachText?: RideVerdictModel;
    readonly cards?: CoachCards;
    readonly logger?: { warn(event: string): void };
    readonly ftp?: PlanCalendarFtpParts;
    readonly refreshFtp?: () => Promise<void>;
    readonly rideRows?: RideRows;
  },
): PlanCalendarOperations & { afterSync(): Promise<void>; postKept(): Promise<void> } {
  const mirror = createPlanCalendarMirrorRepository(deps.store);
  const athleteId = () => deps.ftp?.athleteId() ?? null;
  const rideFtp = createRideFtpReader({
    store: deps.store,
    athleteId,
    dateKeyOfMs: deps.dateKeyOfMs,
  });
  const ftp: OneFtpReadDeps = {
    store: deps.store,
    icu: deps.ftp?.icu ?? NO_ICU_SETTINGS,
    tests: deps.ftp?.tests ?? createStoredFtpTestResults(deps.store),
    todayDateKey: deps.todayDateKey,
    now: deps.now,
    dateKeyOfMs: deps.dateKeyOfMs,
    newId: () => deps.identity.newUlid(),
    athleteId,
    proposalRide: createFtpProposalRideReader({ ...deps, rideFtp }),
  };
  const file = deps.calendar.rideFile ?? NO_RIDE_FILE;
  const laps = rideFileLaps({ store: deps.store, file, now: deps.now, logger: deps.logger });
  const streams = rideFileStreams({ store: deps.store, file, now: deps.now });
  const cards = deps.cards;
  const debriefs =
    cards === undefined
      ? undefined
      : createRideDebriefs({ ...deps, rideFtp, cards, review: () => review });
  const review = createPlanCalendarReview({
    ...deps,
    rideFtp,
    laps,
    streams,
    ...(debriefs === undefined ? {} : { verdictKept: debriefs.posted }),
  });
  const describer = () =>
    readPlanWorkoutDescriber({ store: deps.store, athleteId: ftp.athleteId() });
  return {
    afterSync: async () => debriefs?.afterSync(),
    postKept: async () => debriefs?.postKept(),
    async "plan.calendar"(raw) {
      const request = PlanCalendarRpcParamsSchema.parse(raw);
      switch (request.action) {
        case "read":
          if (request.afterSync === true)
            await settledWithin(deps.drainIdle, CALENDAR_READ_WAIT_MS);
          return readPlanCalendar(
            {
              store: deps.store,
              identity: deps.identity,
              todayDateKey: deps.todayDateKey(),
              calendarConnected: deps.calendarConnected(),
              dateKeyOfMs: deps.dateKeyOfMs,
              athleteId: ftp.athleteId(),
              logger: deps.logger,
            },
            request,
          );
        case "rides":
          return readRides({ ...deps, rideFtp }, request);
        case "decide-ride": {
          const decided = await decideRide({ ...deps, rideFtp }, request);
          if (decided.status !== "ride") return decided;
          try {
            await review.matchDecided(request.activityId);
          } catch {
            deps.logger?.warn("ride_verdict_not_started");
          }
          return decided;
        }
        case "ride-plan-detail":
          return readRidePlanDetail({ ...deps, rideFtp, laps }, request.activityId, request.open);
        case "ride-rows":
          return readRidePageRows(deps, request.activityId);
        case "read-review":
          return review.read(request.activityId);
        case "check-file":
          return review.checkFile(request.activityId);
        case "write-verdict":
          return review.write(request);
        case "save-note":
          return review.saveNote(request);
        case "ftp":
          return readFtp(ftp);
        case "ftp-answer":
          return answerFtp(ftp, request);
        case "send-again":
          await createPlanReconciliationRepository(deps.store).reopenFailedCleanups(deps.now());
          await settledWithin(deps.changed, SEND_AGAIN_WAIT_MS);
          return { status: "sending" };
        case "read-settings":
          return { status: "settings", weekDelivery: await mirror.readWeekDeliverySetting() };
        case "move-workout":
          return moveWorkout(deps, request);
        case "save-workout-note":
          return saveWorkoutNote(deps, request);
        case "plan-details":
          return planDetails(deps, request);
        case "save-end-choice":
          return saveEndChoice(deps, request);
        case "change-detail":
        case "keep-change":
        case "approve-change":
        case "put-back":
        case "life-happened": {
          const changeDeps = {
            ...deps,
            ftp: { athleteId },
            mirror: deps.calendar.mirror,
            describe: await describer(),
          };
          if (request.action === "change-detail") return changeDetail(changeDeps, request);
          if (request.action === "keep-change") return keepChange(changeDeps, request);
          if (request.action === "approve-change") return approveChange(changeDeps, request);
          if (request.action === "life-happened") return lifeHappenedTap(changeDeps, request);
          return putBackChange(changeDeps, request);
        }
        case "save-settings":
          await mirror.writeWeekDeliverySetting(request.weekDelivery, deps.now());
          void deps.changed();
          return { status: "settings", weekDelivery: request.weekDelivery };
        case "approve-weeks":
          return approveWeeks({ ...deps, ftp }, request);
        case "read-start-ftp":
          return {
            status: "start-ftp",
            startFtp: await readStartFtp(
              {
                store: deps.store,
                icu: ftp.icu,
                storeWatts: async () =>
                  (await readOneFtp(deps.store, ftp.athleteId())).current?.watts ?? null,
              },
              request.planId,
            ),
          };
      }
    },
  };
}
