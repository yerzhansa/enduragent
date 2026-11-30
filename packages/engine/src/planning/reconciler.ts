import {
  addCivilDays,
  type PlanReconciliationJobRecord,
  type PlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import { PLAN_MIRROR_EXTERNAL_ID_PREFIX } from "../sport/event-provenance.js";

export { PLAN_MIRROR_EXTERNAL_ID_PREFIX };
export const PLAN_MIRROR_DAYS = 7 as const;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export interface PlanMirrorEvent {
  readonly id: number;
  readonly dateKey: number;
  readonly externalId: string | null;
  readonly category?: string | null;
  readonly name?: string | null;
  readonly durationS?: number | null;
  readonly description?: string | null;
  readonly type?: string | null;
  readonly workoutDoc?: Readonly<Record<string, unknown>> | null;
  readonly updated?: string | null;
}

export interface PlanMirrorUpdateInput {
  readonly eventId: number;
  readonly dateKey: number;
  readonly name: string;
  readonly durationS: number | null;
  readonly structureJson: string;
  readonly sport?: string;
}

export interface PlanMirrorCreateInput {
  readonly planId: string;
  readonly planWorkoutId: string;
  readonly dateKey: number;
  readonly externalId: string;
  readonly name: string;
  readonly sport: string;
  readonly durationS: number | null;
  readonly structureJson: string;
}

export interface PlanMirrorCalendarPort {
  listEvents(input: {
    readonly startDateKey: number;
    readonly endDateKey: number;
  }): Promise<readonly PlanMirrorEvent[]>;
  createEvent(input: PlanMirrorCreateInput): Promise<unknown>;
  deleteEvent(input: { readonly eventId: number }): Promise<unknown>;
  readEvent?(input: { readonly eventId: number }): Promise<PlanMirrorEvent>;
  updateEvent(input: PlanMirrorUpdateInput): Promise<unknown>;
}

export interface PlanReconcilerIdentity {
  newId(): string;
}

export interface PlanReconcilerDeps {
  readonly repository: PlanReconciliationRepository;
  readonly calendar: PlanMirrorCalendarPort;
  readonly identity: PlanReconcilerIdentity;
  now(): number;
}

export type PlanReconciliationDomainState =
  | "activation-local"
  | "reconcile-running"
  | "reconcile-failed"
  | "reconcile-retrying"
  | "reconcile-failed-again"
  | "reconcile-crash-resume"
  | "reconcile-verified";

export interface PlanReconciliationProjection {
  readonly job: PlanReconciliationJobRecord;
  readonly state: PlanReconciliationDomainState;
  readonly created: number;
  readonly pending: number;
  readonly failed: number;
  readonly total: number;
}

export class PlanReconciliationError extends Error {
  readonly code: "plan-not-active" | "invalid-workout" | "invalid-provider-event" | "missing-job";

  constructor(code: PlanReconciliationError["code"]) {
    super(`plan reconciliation failed: ${code}`);
    this.name = "PlanReconciliationError";
    this.code = code;
  }
}

export function planMirrorExternalId(planId: string, planWorkoutId: string): string {
  if (!ULID.test(planId) || !ULID.test(planWorkoutId)) {
    throw new PlanReconciliationError("invalid-workout");
  }
  return `${PLAN_MIRROR_EXTERNAL_ID_PREFIX}${planId}:${planWorkoutId}`;
}

export function planMirrorExternalIdPrefix(planId: string): string {
  if (!ULID.test(planId)) throw new PlanReconciliationError("invalid-workout");
  return `${PLAN_MIRROR_EXTERNAL_ID_PREFIX}${planId}:`;
}

function groupedEvents(events: readonly PlanMirrorEvent[]): Map<string, PlanMirrorEvent[]> {
  const grouped = new Map<string, PlanMirrorEvent[]>();
  for (const event of events) {
    if (
      !Number.isSafeInteger(event.id) ||
      event.id <= 0 ||
      !Number.isSafeInteger(event.dateKey) ||
      (event.externalId !== null && typeof event.externalId !== "string")
    ) {
      throw new PlanReconciliationError("invalid-provider-event");
    }
    if (event.externalId === null) continue;
    const values = grouped.get(event.externalId) ?? [];
    values.push(event);
    grouped.set(event.externalId, values);
  }
  return grouped;
}

function jobState(job: PlanReconciliationJobRecord): PlanReconciliationDomainState {
  if (job.status === "pending") return "activation-local";
  if (job.status === "verified") return "reconcile-verified";
  if (job.status === "running" || job.status === "retrying") {
    if (job.lastResumedAttempt === job.attemptCount) return "reconcile-crash-resume";
    return job.status === "retrying" ? "reconcile-retrying" : "reconcile-running";
  }
  return job.failureCount > 1 ? "reconcile-failed-again" : "reconcile-failed";
}

export async function projectPlanReconciliation(
  repository: PlanReconciliationRepository,
  job: PlanReconciliationJobRecord,
): Promise<PlanReconciliationProjection> {
  const items = await repository.readItems(job.id);
  const created = items.filter(
    (item) => item.status === "created" || item.status === "verified",
  ).length;
  const failed = items.filter((item) => item.status === "failed").length;
  const pending = items.length - created - failed;
  return Object.freeze({
    job,
    state: jobState(job),
    created,
    pending,
    failed,
    total: items.length,
  });
}

async function failListedJob(
  deps: PlanReconcilerDeps,
  job: PlanReconciliationJobRecord,
): Promise<PlanReconciliationProjection> {
  const failed = await deps.repository.failJob(job.id, "calendar-list-failed", deps.now());
  return projectPlanReconciliation(deps.repository, failed);
}

async function finishJob(
  deps: PlanReconcilerDeps,
  job: PlanReconciliationJobRecord,
): Promise<PlanReconciliationProjection> {
  const items = await deps.repository.readItems(job.id);
  const failed = items.find((item) => item.status === "failed");
  if (failed !== undefined) {
    const failedJob = await deps.repository.failJob(
      job.id,
      failed.lastErrorCode ?? "calendar-verification-failed",
      deps.now(),
    );
    return projectPlanReconciliation(deps.repository, failedJob);
  }
  const verified = await deps.repository.verifyJob(job.id, deps.now());
  return projectPlanReconciliation(deps.repository, verified);
}

function cleanupExpected(event: PlanMirrorEvent): string {
  return JSON.stringify({
    eventId: event.id,
    dateKey: event.dateKey,
    externalId: event.externalId,
  });
}

export async function cleanupPlanMirror(
  input: {
    readonly planId: string;
    readonly todayDateKey: number;
    readonly startDateKey?: number;
    readonly endDateKey: number;
  },
  deps: PlanReconcilerDeps,
): Promise<PlanReconciliationProjection> {
  const startDateKey = input.startDateKey ?? addCivilDays(input.todayDateKey, 1);
  const now = deps.now();
  const job = await deps.repository.createOrGetJob({
    id: deps.identity.newId(),
    planId: input.planId,
    kind: "cleanup",
    windowStartDateKey: startDateKey,
    windowEndDateKey: input.endDateKey,
    createdAtMs: now,
  });
  const running = await deps.repository.beginAttempt(job.id, deps.now());
  let before: Map<string, PlanMirrorEvent[]>;
  try {
    before = groupedEvents(
      await deps.calendar.listEvents({
        startDateKey,
        endDateKey: input.endDateKey,
      }),
    );
  } catch {
    return failListedJob(deps, running);
  }
  const prefix = planMirrorExternalIdPrefix(input.planId);
  const eligible = [...before.entries()].filter(
    ([externalId, events]) =>
      externalId.startsWith(prefix) &&
      events.some((event) => event.dateKey >= startDateKey && event.dateKey <= input.endDateKey),
  );
  for (const [externalId, events] of eligible) {
    const [first] = events;
    if (first === undefined) continue;
    await deps.repository.prepareItem({
      id: deps.identity.newId(),
      jobId: job.id,
      planWorkoutId: null,
      operation: "delete",
      dateKey: first.dateKey,
      externalId,
      expectedJson: JSON.stringify(events.map((event) => JSON.parse(cleanupExpected(event)))),
      createdAtMs: deps.now(),
    });
  }
  for (const item of await deps.repository.readItems(job.id)) {
    const matches = before.get(item.externalId) ?? [];
    if (matches.length === 0) {
      await deps.repository.verifyItem(item.id, null, deps.now());
      continue;
    }
    await deps.repository.startItem(item.id, deps.now());
    let failed = false;
    for (const event of matches) {
      try {
        await deps.calendar.deleteEvent({ eventId: event.id });
      } catch {
        failed = true;
      }
    }
    if (failed) await deps.repository.failItem(item.id, "calendar-delete-failed", deps.now());
  }
  let after: Map<string, PlanMirrorEvent[]>;
  try {
    after = groupedEvents(
      await deps.calendar.listEvents({
        startDateKey,
        endDateKey: input.endDateKey,
      }),
    );
  } catch {
    for (const item of await deps.repository.readItems(job.id)) {
      if (item.status === "running") {
        await deps.repository.failItem(item.id, "calendar-verification-failed", deps.now());
      }
    }
    return failListedJob(deps, running);
  }
  for (const item of await deps.repository.readItems(job.id)) {
    const remaining = after.get(item.externalId) ?? [];
    if (remaining.length === 0) {
      await deps.repository.verifyItem(item.id, null, deps.now());
    } else {
      await deps.repository.failItem(item.id, "calendar-verification-failed", deps.now());
    }
  }
  return finishJob(deps, running);
}
