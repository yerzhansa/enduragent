import {
  addCivilDays,
  type PlanCalendarMirrorRepository,
  type PlanIcuCopyRecord,
  type PlanWorkoutRecord,
  type PlanReconciliationErrorReason,
  type PlanReconciliationJobRecord,
  type PlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import { decodeCloseChoice } from "./calendar-codec.js";
import {
  expectedIcuFingerprint,
  groupedByWorkout,
  icuEventFingerprint,
  readIcuCopies,
  readIcuSighting,
  saveIcuCopy,
  storedIcuCopy,
  type CalendarMirrorPort,
  type DescribeWorkout,
} from "./calendar-mirror.js";
import { writeIfUnchanged } from "./conditional-write.js";
import { icuCopyDeleted, type IcuCopy } from "./icu-copy.js";
import { cleanupDeletes, type PlanCopyOnIcu, type PlanEnding } from "./plan-ending.js";
import type { PlanMirrorEvent } from "./reconciler.js";

export interface CalendarCleanupDeps {
  readonly calendar: CalendarMirrorPort;
  readonly workouts: (planId: string) => Promise<readonly PlanWorkoutRecord[]>;
  readonly mirror: PlanCalendarMirrorRepository;
  readonly reconciliation: PlanReconciliationRepository;
  readonly describers: readonly DescribeWorkout[];
  now(): number;
}

export type CalendarCleanupResult =
  | { readonly kind: "verified"; readonly removed: number; readonly kept: number }
  | { readonly kind: "failed" };

function leftByPlan(stored: PlanIcuCopyRecord | undefined): boolean {
  if (stored === undefined) return true;
  const copy = storedIcuCopy(stored);
  return copy.kind === "not-sent" && copy.owner === "plan";
}

type FailureReason = PlanReconciliationErrorReason | null;

type DeleteResult =
  | { readonly kind: "deleted" | "absent" | "changed" }
  | { readonly kind: "failed"; readonly reason: FailureReason };

const REFUSED_KINDS: ReadonlySet<unknown> = new Set(["Unauthorized", "Forbidden", "NotFound"]);
const NO_ANSWER_KINDS: ReadonlySet<unknown> = new Set([
  "Timeout",
  "Network",
  "RateLimit",
  "Validation",
]);

function icuFailureReason(error: unknown): FailureReason {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== "object" || cause === null || !("kind" in cause)) return null;
  if (REFUSED_KINDS.has(cause.kind)) return "refused";
  if (NO_ANSWER_KINDS.has(cause.kind)) return "no-answer";
  if (cause.kind !== "Http" || !("status" in cause) || typeof cause.status !== "number") {
    return null;
  }
  return cause.status >= 400 && cause.status < 500 ? "refused" : "no-answer";
}

function alreadyGone(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "kind" in cause &&
    (cause.kind === "NotFound" || ("status" in cause && cause.status === 404))
  );
}

function worse(left: FailureReason, right: FailureReason): FailureReason {
  return left === "refused" || right === "refused" ? "refused" : (left ?? right);
}

async function deleteIfUnchanged(
  calendar: CalendarMirrorPort,
  eventId: number,
  expected: { readonly fingerprint: string },
): Promise<DeleteResult> {
  const result = await writeIfUnchanged({
    read: () => readIcuSighting(calendar, eventId),
    alreadyWritten: (current) => current.kind === "absent",
    stillAsSeen: (current) =>
      current.kind === "present" && current.version.fingerprint === expected.fingerprint,
    write: async () => {
      await calendar.deleteEvent({ eventId });
      return eventId;
    },
  });
  if (result.kind === "write-failed" && alreadyGone(result.error)) return { kind: "absent" };
  if (result.kind === "read-failed" || result.kind === "write-failed") {
    return { kind: "failed", reason: icuFailureReason(result.error) };
  }
  if (result.kind === "changed") return { kind: "changed" };
  return { kind: result.kind === "written" ? "deleted" : "absent" };
}

function released(copy: IcuCopy, events: readonly PlanMirrorEvent[]): IcuCopy {
  if (copy.kind === "removed-by-you") return copy;
  const event =
    events.find((listed) => copy.kind === "kept-as-yours" && listed.id === copy.eventId) ??
    events[0];
  if (event === undefined) return copy.kind === "kept-as-yours" ? copy : icuCopyDeleted(copy);
  const durationS = event.durationS ?? null;
  return {
    kind: "kept-as-yours",
    eventId: event.id,
    lastSeen: {
      dateKey: event.dateKey,
      name: event.name ?? null,
      durationS:
        durationS !== null && Number.isFinite(durationS) && durationS >= 0
          ? Math.round(durationS)
          : null,
    },
  };
}

interface CleanupRun {
  readonly running: PlanReconciliationJobRecord;
  readonly records: ReadonlyMap<string, PlanIcuCopyRecord>;
  readonly targets: ReturnType<typeof cleanupDeletes>;
  readonly listed: ReadonlyMap<string, readonly PlanMirrorEvent[]>;
}

async function removeAndRelease(
  { running, records, targets, listed }: CleanupRun,
  deps: CalendarCleanupDeps,
  tally: { removed: number },
): Promise<CalendarCleanupResult> {
  let reason: FailureReason = null;
  const failed = new Set<string>();
  const deleted = new Map<string, number>();
  for (const target of targets) {
    const result = await deleteIfUnchanged(deps.calendar, target.eventId, target.expected);
    if (result.kind === "failed") {
      failed.add(target.planWorkoutId);
      reason = worse(reason, result.reason);
      continue;
    }
    if (result.kind === "changed") continue;
    deleted.set(target.planWorkoutId, target.eventId);
    tally.removed += result.kind === "deleted" ? 1 : 0;
    const stored = records.get(target.planWorkoutId);
    await saveIcuCopy(deps, {
      planId: running.planId,
      planWorkoutId: target.planWorkoutId,
      fallbackDateKey: stored?.dateKey ?? running.windowStartDateKey,
      stored,
      copy: icuCopyDeleted(storedIcuCopy(stored)),
      lastWrite: { kind: "ok" },
    });
  }
  const expected = new Map(
    (await deps.workouts(running.planId)).map((workout) => [
      workout.id,
      new Set(deps.describers.map((describe) => expectedIcuFingerprint(workout, describe))),
    ]),
  );
  const releases: [string, readonly PlanMirrorEvent[]][] = [];
  for (const [planWorkoutId, events] of listed) {
    const stored = records.get(planWorkoutId);
    const deletedEventId = deleted.get(planWorkoutId);
    if (deletedEventId === undefined && !leftByPlan(stored)) {
      releases.push([planWorkoutId, events]);
      continue;
    }
    const unproven: PlanMirrorEvent[] = [];
    for (const event of events) {
      if (event.id === deletedEventId) continue;
      const fingerprint = icuEventFingerprint(event);
      if (expected.get(planWorkoutId)?.has(fingerprint) !== true) {
        unproven.push(event);
        continue;
      }
      const result = await deleteIfUnchanged(deps.calendar, event.id, { fingerprint });
      if (result.kind === "failed") {
        failed.add(planWorkoutId);
        reason = worse(reason, result.reason);
      }
      if (result.kind === "deleted") tally.removed += 1;
      if (result.kind === "changed") unproven.push(event);
    }
    if (deletedEventId === undefined && unproven.length > 0) {
      releases.push([planWorkoutId, unproven]);
    }
  }
  if (failed.size > 0) {
    await deps.reconciliation.failJob(running.id, "calendar-delete-failed", deps.now(), {
      reason,
      workouts: failed.size,
      removed: tally.removed,
    });
    return { kind: "failed" };
  }
  let kept = 0;
  for (const [planWorkoutId, events] of releases) {
    const stored = records.get(planWorkoutId);
    if (stored === undefined) continue;
    const copy = released(storedIcuCopy(stored), events);
    kept += copy.kind === "kept-as-yours" ? 1 : 0;
    await saveIcuCopy(deps, {
      planId: running.planId,
      planWorkoutId,
      fallbackDateKey: stored.dateKey,
      stored,
      copy,
      lastWrite: stored.lastWrite,
    });
  }
  for (const item of await deps.reconciliation.readItems(running.id)) {
    await deps.reconciliation.deleteItem(item.id);
  }
  await deps.reconciliation.verifyJob(running.id, deps.now(), { removed: tally.removed, kept });
  return { kind: "verified", removed: tally.removed, kept };
}

export async function cleanupPlanCalendar(
  job: PlanReconciliationJobRecord,
  deps: CalendarCleanupDeps,
): Promise<CalendarCleanupResult> {
  const running = await deps.reconciliation.beginAttempt(job.id, deps.now());
  const closedOnDateKey = addCivilDays(running.windowStartDateKey, -1);
  const delivery = await deps.mirror.readDelivery(running.planId);
  const ending: PlanEnding = {
    kind: "closed",
    reason: "ended",
    closedOnDateKey,
    athleteChanges:
      delivery === undefined ? { kind: "keep-them" } : decodeCloseChoice(delivery.closeChoiceJson),
    cleanup: { kind: "running" },
    replacement: { kind: "no-replacement" },
  };
  const records = await readIcuCopies(deps.mirror, running.planId);
  const copies: PlanCopyOnIcu[] = [...records.values()].map((record) => ({
    planWorkoutId: record.planWorkoutId,
    dateKey: record.dateKey,
    copy: storedIcuCopy(record),
  }));
  const targets = cleanupDeletes(copies, ending);
  let listed: ReadonlyMap<string, readonly PlanMirrorEvent[]>;
  try {
    listed = groupedByWorkout(
      running.planId,
      await deps.calendar.listEvents({
        startDateKey: running.windowStartDateKey,
        endDateKey: running.windowEndDateKey,
      }),
    );
  } catch (error) {
    await deps.reconciliation.failJob(running.id, "calendar-list-failed", deps.now(), {
      reason: icuFailureReason(error),
      workouts: targets.length,
    });
    return { kind: "failed" };
  }
  const tally = { removed: 0 };
  try {
    return await removeAndRelease({ running, records, targets, listed }, deps, tally);
  } catch (error) {
    const current = await deps.reconciliation.readJob(running.id);
    if (current?.status === "running" || current?.status === "retrying") {
      await deps.reconciliation.failJob(running.id, "calendar-verification-failed", deps.now(), {
        reason: null,
        workouts: null,
        removed: tally.removed,
      });
    }
    throw error;
  }
}
