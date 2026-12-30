import type {
  PlanCalendarEarlierVerdict,
  PlanCalendarRide,
  PlanCalendarRideReview,
  PlanCalendarRpcResult,
  PlanCalendarVerdict,
  PlanCalendarVerdictExpected,
  PlanCalendarVerdictMarker,
  PlanCalendarVerdictTrigger,
} from "@enduragent/coach-contract";
import {
  COACH_TEXT_NOT_WRITTEN,
  coachTextMarker,
  coachTextStep,
  sameCoachTextMatch,
  type CoachText,
  type CoachTextBasis,
  type CoachTextEvent,
  type CoachTextFrom,
  type CoachTextMatch,
} from "@enduragent/engine/calendar";
import {
  COACH_TEXT_DEADLINE_MS,
  type CoachTextWriterPort,
} from "@enduragent/engine/coach-text-writer";
import {
  createActivityReviewRepository,
  type ActivityReviewAttempt,
  type ActivityReviewEarlier,
  type ActivityReviewRecord,
  type ActivityReviewTrigger,
} from "@enduragent/kernel/planning";
import { checkTargetOf } from "./plan-calendar-ride-data.js";
import { rideDetailOf, type RidePlanDetailDeps } from "./plan-calendar-ride-detail.js";
import { readRideInPlan } from "./plan-calendar-rides.js";
import {
  verdictFactsOf,
  verdictFrom,
  type VerdictContext,
  type VerdictFacts,
} from "./plan-calendar-verdict-facts.js";
import type { RideFileRide } from "./ride-file-laps.js";
import type { RideFileStreams, RideStreamsTarget } from "./ride-file-streams.js";
import { rideInApp } from "./ride-in-app.js";
import { settledWithin } from "./settled-within.js";

export const LAPS_WAIT_MS = 30_000;
export const VERDICT_JOB_MS = COACH_TEXT_DEADLINE_MS + 15_000;
export const VERDICT_LEASE_MS = LAPS_WAIT_MS + VERDICT_JOB_MS + 15_000;
export const SYNCED_VERDICTS_PER_DAY = 3;

export interface RideVerdictModel extends CoachTextWriterPort {
  available(): boolean;
}

export interface PlanCalendarReviewDeps extends RidePlanDetailDeps {
  readonly streams: RideFileStreams;
  readonly now: () => number;
  readonly coachText?: RideVerdictModel;
  readonly verdictKept?: (activityId: string) => Promise<void>;
  readonly logger?: { warn(event: string): void };
}

type Refusal = Extract<PlanCalendarRpcResult, { status: "refused" }>;
type Blocked = PlanCalendarRideReview["blocked"];

interface Job {
  readonly activityId: string;
  readonly startedAtMs: number;
  readonly for: CoachTextMatch;
  readonly written: VerdictFacts;
  readonly noteAfterRide: string | null;
  readonly waitForLaps: boolean;
}

type Used = Pick<ActivityReviewAttempt, "from" | "usedPlan" | "usedWorkoutNote" | "usedRideNote">;

const REFUSED: Refusal = Object.freeze({ status: "refused", reason: "review-changed" });

interface LiveJobs {
  readonly started: Map<string, number>;
  readonly waiting: Map<string, ActivityReviewRecord>;
}

const LIVE_JOBS = new WeakMap<object, LiveJobs>();

function liveJobsOf(store: object): LiveJobs {
  const known = LIVE_JOBS.get(store);
  if (known !== undefined) return known;
  const jobs: LiveJobs = { started: new Map(), waiting: new Map() };
  LIVE_JOBS.set(store, jobs);
  return jobs;
}

function empty(activityId: string): ActivityReviewRecord {
  return { activityId, verdict: { state: "not-written" }, replies: 0, earlier: null, note: null };
}

function fromOf(from: ActivityReviewAttempt["from"], context: VerdictContext): CoachTextFrom {
  return from ?? (context.shown.data.streams ? "file" : "summary");
}

function textOf(record: ActivityReviewRecord, context: VerdictContext | null): CoachText {
  const verdict = record.verdict;
  switch (verdict.state) {
    case "not-written":
      return COACH_TEXT_NOT_WRITTEN;
    case "writing":
      return { kind: "writing", startedFor: verdict.for };
    case "failed":
      return { kind: "failed", startedFor: verdict.for, failedBy: verdict.failedBy };
    case "kept":
      return {
        kind: "kept",
        writtenFor: verdict.for,
        writtenFrom: context === null ? "file" : fromOf(verdict.from, context),
      };
  }
}

function basisOf(context: VerdictContext): CoachTextBasis {
  const { read, shown } = context;
  const data = shown.data.file === "waiting" ? "waiting-for-file" : verdictFrom(context);
  switch (read.ride.match.kind) {
    case "suggested":
      return { kind: "waiting-for-match" };
    case "confirmed":
      return {
        kind: "decided",
        match: { kind: "workout", planWorkoutId: read.ride.match.planWorkoutId },
        data,
      };
    case "none":
      return { kind: "decided", match: { kind: "no-workout" }, data };
  }
}

export function hasFileData(ride: PlanCalendarRide): boolean {
  return (
    ride.durationS !== null &&
    ride.durationS > 0 &&
    (ride.averagePowerW !== null || ride.averageHeartRateBpm !== null)
  );
}

function blockedOf(context: VerdictContext, model: RideVerdictModel | undefined): Blocked {
  const data = context.shown.data;
  if (data.file === "waiting") return "waiting-for-file";
  if (data.file !== "typed-in" && !data.streams && !hasFileData(context.read.ride)) {
    return "no-file";
  }
  if (model?.available() !== true) return "no-model";
  return context.read.ride.match.kind === "suggested" ? "waiting-for-match" : "none";
}

function markerOf(
  attempt: Pick<ActivityReviewAttempt, "for" | "from">,
  context: VerdictContext,
): PlanCalendarVerdictMarker {
  const kept: CoachText = {
    kind: "kept",
    writtenFor: attempt.for,
    writtenFrom: fromOf(attempt.from, context),
  };
  const marker = coachTextMarker(kept, basisOf(context));
  switch (marker.kind) {
    case "current":
      return marker;
    case "written-before-laps":
      return { kind: "laps-arrived" };
    case "written-before-file":
      return { kind: "file-arrived" };
    case "written-for-another-match":
      break;
  }
  const match = context.read.ride.match;
  switch (match.kind) {
    case "confirmed":
      return { kind: "matched-to", name: match.name };
    case "none":
      return { kind: "matched-extra" };
    case "suggested":
      return { kind: "match-pending" };
  }
}

type KeptView = Pick<
  PlanCalendarEarlierVerdict,
  "trigger" | "from" | "usedPlan" | "usedWorkoutNote" | "usedRideNote" | "marker"
>;

function triggerOf(
  trigger: ActivityReviewTrigger,
  from: CoachTextFrom,
  writtenAtMs: number,
  context: VerdictContext,
): PlanCalendarVerdictTrigger {
  const { check, waitEndsAtMs } = context.shown.data;
  if (trigger !== "opened" || check === null || check.waitedAtMs > writtenAtMs) return trigger;
  if (from !== "summary") return "arrived";
  return waitEndsAtMs !== null && check.waitedAtMs < waitEndsAtMs ? "reopened" : "opened";
}

function keptView(
  attempt: Used & Pick<ActivityReviewAttempt, "for" | "trigger"> & { readonly writtenAtMs: number },
  context: VerdictContext,
): KeptView {
  const from = fromOf(attempt.from, context);
  return {
    trigger: triggerOf(attempt.trigger, from, attempt.writtenAtMs, context),
    from: from === "summary" ? "summary" : "file",
    usedPlan: attempt.usedPlan,
    usedWorkoutNote: attempt.usedWorkoutNote,
    usedRideNote: attempt.usedRideNote,
    marker: markerOf(attempt, context),
  };
}

function earlierView(
  earlier: ActivityReviewEarlier | null,
  context: VerdictContext,
): PlanCalendarEarlierVerdict | null {
  if (earlier === null) return null;
  return {
    text: earlier.text,
    writtenAtMs: earlier.writtenAtMs,
    ...keptView(earlier, context),
    replies: earlier.replies,
  };
}

function verdictView(record: ActivityReviewRecord, context: VerdictContext): PlanCalendarVerdict {
  const verdict = record.verdict;
  switch (verdict.state) {
    case "not-written":
    case "writing":
      return { state: verdict.state };
    case "failed":
      return {
        state: "failed",
        failedBy: verdict.failedBy,
        earlier: earlierView(record.earlier, context),
      };
    case "kept":
      return {
        state: "kept",
        text: verdict.text,
        writtenAtMs: verdict.writtenAtMs,
        ...keptView(verdict, context),
      };
  }
}

function earlierOf(record: ActivityReviewRecord): ActivityReviewEarlier | null {
  const verdict = record.verdict;
  if (verdict.state !== "kept") return record.earlier;
  return {
    text: verdict.text,
    writtenAtMs: verdict.writtenAtMs,
    for: verdict.for,
    trigger: verdict.trigger,
    from: verdict.from,
    usedPlan: verdict.usedPlan,
    usedWorkoutNote: verdict.usedWorkoutNote,
    usedRideNote: verdict.usedRideNote,
    replies: record.replies,
  };
}

function usedOf(written: VerdictFacts): Used {
  const { matched, noteAfterRide } = written.facts;
  const planWorkout = matched.kind === "workout" || matched.kind === "race";
  return {
    from: written.from,
    usedPlan: planWorkout || matched.kind === "extra",
    usedWorkoutNote: planWorkout && matched.noteBeforeRide !== null,
    usedRideNote: noteAfterRide !== null,
  };
}

function readingLaps(context: VerdictContext): boolean {
  const detail = context.shown.detail;
  return (
    detail?.kind === "steps" &&
    detail.alignedBy.kind === "time" &&
    detail.alignedBy.reason === "reading"
  );
}

function reviewView(
  record: ActivityReviewRecord,
  context: VerdictContext,
  model: RideVerdictModel | undefined,
): PlanCalendarRpcResult {
  return {
    status: "review",
    review: {
      activityId: record.activityId,
      verdict: verdictView(record, context),
      replies: record.replies,
      blocked: blockedOf(context, model),
      fileCheckedAtMs: context.shown.data.checkedAtMs,
      note: record.note,
    },
  };
}

function checkOf(context: VerdictContext): RideStreamsTarget | null {
  const record = checkTargetOf(context.shown.data);
  return record === null
    ? null
    : {
        activityId: context.read.ride.activityId,
        providerActivityId: record.id,
        startS: record.startS,
      };
}

function sameExpected(
  record: ActivityReviewRecord,
  expected: PlanCalendarVerdictExpected,
): boolean {
  return record.verdict.state === expected.state && record.replies === expected.replies;
}

export function createPlanCalendarReview(deps: PlanCalendarReviewDeps) {
  const reviews = createActivityReviewRepository(deps.store);
  const live = liveJobsOf(deps.store);

  const contextOf = async (activityId: string): Promise<VerdictContext | undefined> => {
    const read = await readRideInPlan(deps, activityId);
    if (read === undefined) return undefined;
    return { read, shown: await rideDetailOf(deps, read, false) };
  };

  const inTransaction = async <T>(
    work: (downloads: (download: RideFileRide | null) => void) => Promise<T>,
  ): Promise<T> => {
    const started: (RideFileRide | null)[] = [];
    try {
      return await deps.store.transaction(() => work((download) => started.push(download)));
    } finally {
      for (const download of started) deps.laps.start(download);
    }
  };

  const failWriting = async (record: ActivityReviewRecord): Promise<ActivityReviewRecord> => {
    const verdict = record.verdict;
    const step = coachTextStep(textOf(record, null), { type: "writing-abandoned" });
    if (verdict.state !== "writing" || step.text.kind !== "failed") return record;
    const failed: ActivityReviewRecord = {
      ...record,
      verdict: { ...verdict, state: "failed", failedBy: step.text.failedBy },
    };
    await reviews.save(failed, deps.now());
    return failed;
  };

  const settled = async (activityId: string): Promise<ActivityReviewRecord> => {
    const record = (await reviews.read(activityId)) ?? empty(activityId);
    const verdict = record.verdict;
    if (
      verdict.state !== "writing" ||
      deps.now() - verdict.startedAtMs < VERDICT_LEASE_MS ||
      live.started.get(activityId) === verdict.startedAtMs
    ) {
      return record;
    }
    return failWriting(record);
  };

  const writingFor = async (job: Job) => {
    const record = await reviews.read(job.activityId);
    const verdict = record?.verdict;
    return record !== undefined &&
      verdict?.state === "writing" &&
      verdict.startedAtMs === job.startedAtMs
      ? { record, verdict }
      : null;
  };

  const shownRecord = async (activityId: string): Promise<ActivityReviewRecord> => {
    const record = await settled(activityId);
    const waiting = live.waiting.get(activityId);
    return waiting === undefined ? record : { ...waiting, note: record.note };
  };

  const spend = (job: Job): Promise<boolean> =>
    deps.store.transaction(async () => {
      const waiting = live.waiting.get(job.activityId);
      if (waiting?.verdict.state !== "writing" || waiting.verdict.startedAtMs !== job.startedAtMs) {
        return false;
      }
      live.waiting.delete(job.activityId);
      if (!(await rideInApp(deps.store, job.activityId))) return false;
      const record = await settled(job.activityId);
      if (record.verdict.state === "writing" || record.replies !== waiting.replies - 1)
        return false;
      await reviews.save({ ...waiting, note: record.note }, deps.now());
      return true;
    });

  const finish = async (job: Job, written: VerdictFacts, text: string | null): Promise<boolean> =>
    deps.store.transaction(async () => {
      const writing = await writingFor(job);
      if (writing === null) return false;
      const { record, verdict } = writing;
      const event: CoachTextEvent =
        text === null
          ? { type: "writing-failed" }
          : { type: "writing-finished", from: written.from };
      const step = coachTextStep({ kind: "writing", startedFor: verdict.for }, event);
      const now = Math.max(deps.now(), verdict.startedAtMs);
      await reviews.save(
        step.text.kind === "kept" && text !== null
          ? {
              ...record,
              verdict: { ...verdict, ...usedOf(written), state: "kept", text, writtenAtMs: now },
              earlier: null,
            }
          : {
              ...record,
              verdict: {
                ...verdict,
                state: "failed",
                failedBy: step.text.kind === "failed" ? step.text.failedBy : "model",
              },
            },
        now,
      );
      return step.text.kind === "kept" && text !== null;
    });

  const afterLaps = async (job: Job): Promise<VerdictFacts | null> => {
    if (!job.waitForLaps) return job.written;
    await settledWithin(() => deps.laps.settled(job.activityId), LAPS_WAIT_MS);
    if (!(await spend(job))) return null;
    const fresh = await inTransaction(async (downloads) => {
      const context = await contextOf(job.activityId);
      if (context === undefined) return null;
      downloads(context.shown.download);
      const basis = basisOf(context);
      if (
        basis.kind !== "decided" ||
        basis.data === "waiting-for-file" ||
        !sameCoachTextMatch(basis.match, job.for)
      ) {
        return null;
      }
      return verdictFactsOf(deps.store, context, job.noteAfterRide);
    });
    return fresh ?? job.written;
  };

  const run = async (job: Job, model: RideVerdictModel): Promise<void> => {
    const written = await afterLaps(job);
    if (written === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, VERDICT_JOB_MS);
    });
    let text: string | null;
    try {
      text = await Promise.race([model.writeCoachText(written.facts, controller.signal), expired]);
    } catch {
      text = null;
    } finally {
      clearTimeout(timer);
    }
    if (!(await finish(job, written, text))) return;
    await deps
      .verdictKept?.(job.activityId)
      .catch(() => deps.logger?.warn("ride_debrief_not_posted"));
  };

  const start = (job: Job | null): void => {
    const model = deps.coachText;
    if (job === null || model === undefined) return;
    live.started.set(job.activityId, job.startedAtMs);
    run(job, model)
      .catch(() => deps.logger?.warn("ride_verdict_not_saved"))
      .finally(() => {
        if (live.started.get(job.activityId) === job.startedAtMs) {
          live.started.delete(job.activityId);
        }
        const waiting = live.waiting.get(job.activityId)?.verdict;
        if (waiting?.state === "writing" && waiting.startedAtMs === job.startedAtMs) {
          live.waiting.delete(job.activityId);
        }
      });
  };

  const step = async (
    activityId: string,
    event: (basis: CoachTextBasis) => CoachTextEvent,
    trigger: ActivityReviewTrigger,
    expected: PlanCalendarVerdictExpected | null,
    syncedOn?: string,
  ): Promise<PlanCalendarRpcResult> => {
    let job: Job | null = null;
    const result = await inTransaction(async (downloads): Promise<PlanCalendarRpcResult> => {
      const context = await contextOf(activityId);
      if (context === undefined) return REFUSED;
      downloads(context.shown.download);
      const waiting = live.waiting.get(activityId);
      if (waiting !== undefined) {
        return reviewView(await shownRecord(activityId), context, deps.coachText);
      }
      const record = await settled(activityId);
      if (expected !== null && !sameExpected(record, expected)) return REFUSED;
      const blocked = blockedOf(context, deps.coachText);
      if (blocked === "no-file" || blocked === "no-model") {
        return reviewView(record, context, deps.coachText);
      }
      const basis = basisOf(context);
      const stepped = coachTextStep(textOf(record, context), event(basis));
      if (
        stepped.effect.kind !== "write" ||
        (syncedOn !== undefined &&
          (await reviews.countSyncedOn(syncedOn)) >= SYNCED_VERDICTS_PER_DAY)
      ) {
        return reviewView(record, context, deps.coachText);
      }
      const writtenFor: CoachTextMatch = stepped.effect.for;
      const noteAfterRide = trigger === "asked" ? (record.note?.text ?? null) : null;
      const written = await verdictFactsOf(deps.store, context, noteAfterRide);
      const waitForLaps = readingLaps(context);
      const startedAtMs = deps.now();
      const writing: ActivityReviewRecord = {
        ...record,
        verdict: { state: "writing", for: writtenFor, trigger, ...usedOf(written), startedAtMs },
        replies: record.replies + 1,
        earlier: earlierOf(record),
      };
      if (waitForLaps) live.waiting.set(activityId, writing);
      else await reviews.save(writing, deps.now());
      if (syncedOn !== undefined) await reviews.recordSynced(activityId, syncedOn, startedAtMs);
      job = { activityId, startedAtMs, for: writtenFor, written, noteAfterRide, waitForLaps };
      return reviewView(writing, context, deps.coachText);
    });
    start(job);
    return result;
  };

  const read = (activityId: string): Promise<PlanCalendarRpcResult> =>
    inTransaction(async (downloads) => {
      const context = await contextOf(activityId);
      if (context === undefined) return REFUSED;
      downloads(context.shown.download);
      return reviewView(await shownRecord(activityId), context, deps.coachText);
    });

  return {
    read,
    async checkFile(activityId: string): Promise<PlanCalendarRpcResult> {
      const target = await inTransaction(async (downloads) => {
        const context = await contextOf(activityId);
        if (context === undefined) return null;
        downloads(context.shown.download);
        return checkOf(context);
      });
      if (target !== null) {
        await deps.streams.check(target).catch(() => deps.logger?.warn("ride_streams_not_read"));
      }
      return read(activityId);
    },
    write(request: {
      readonly activityId: string;
      readonly event: "opens" | "asks-again";
      readonly expected: PlanCalendarVerdictExpected;
    }): Promise<PlanCalendarRpcResult> {
      return step(
        request.activityId,
        (basis) =>
          request.event === "opens"
            ? { type: "athlete-opens", basis }
            : { type: "athlete-asks-again", basis },
        request.event === "opens" ? "opened" : "asked",
        request.expected,
      );
    },
    synced(activityId: string, today: string): Promise<PlanCalendarRpcResult> {
      return step(activityId, (basis) => ({ type: "ride-synced", basis }), "synced", null, today);
    },
    matchDecided(activityId: string): Promise<PlanCalendarRpcResult> {
      return step(
        activityId,
        (basis) => ({ type: "match-decided", basis, page: "open" }),
        "matched",
        null,
      );
    },
    async saveNote(request: {
      readonly activityId: string;
      readonly note: string;
    }): Promise<PlanCalendarRpcResult> {
      return inTransaction(async (downloads) => {
        const context = await contextOf(request.activityId);
        if (context === undefined) return REFUSED;
        downloads(context.shown.download);
        const record = await settled(request.activityId);
        const text = request.note.trim();
        const saved: ActivityReviewRecord = {
          ...record,
          note: text.length === 0 ? null : { text, savedAtMs: deps.now() },
        };
        await reviews.save(saved, deps.now());
        return reviewView(await shownRecord(request.activityId), context, deps.coachText);
      });
    },
  };
}
