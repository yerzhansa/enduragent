import { describe, expect, it } from "vitest";
import type {
  NewPlanReconciliationItem,
  NewPlanReconciliationJob,
  PlanReconciliationErrorCode,
  PlanReconciliationItemRecord,
  PlanReconciliationJobRecord,
  PlanReconciliationKind,
  PlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import {
  cleanupPlanMirror,
  planMirrorExternalId,
  type PlanMirrorCalendarPort,
  type PlanMirrorCreateInput,
  type PlanMirrorEvent,
  type PlanMirrorUpdateInput,
} from "../src/index.js";
import { projectPlanReconciliation } from "../src/planning/reconciler.js";

const PLAN_ID = "01K00000000000000000000001";
const OTHER_PLAN_ID = "01K00000000000000000000002";

class MemoryReconciliationRepository implements PlanReconciliationRepository {
  readonly jobs = new Map<string, PlanReconciliationJobRecord>();
  readonly items = new Map<string, PlanReconciliationItemRecord>();

  async createOrGetJob(record: NewPlanReconciliationJob): Promise<PlanReconciliationJobRecord> {
    const existing = [...this.jobs.values()].find(
      (job) =>
        job.planId === record.planId &&
        job.kind === record.kind &&
        job.windowStartDateKey === record.windowStartDateKey &&
        job.windowEndDateKey === record.windowEndDateKey,
    );
    if (existing !== undefined) return existing;
    const job: PlanReconciliationJobRecord = {
      ...record,
      status: "pending",
      attemptCount: 0,
      failureCount: 0,
      resumedCount: 0,
      lastResumedAttempt: null,
      lastErrorCode: null,
      lastErrorReason: null,
      lastFailedWorkouts: null,
      backgroundFailedAtMs: null,
      removedWorkouts: null,
      keptWorkouts: null,
      updatedAtMs: record.createdAtMs,
      completedAtMs: null,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  async readJob(id: string): Promise<PlanReconciliationJobRecord | undefined> {
    return this.jobs.get(id);
  }

  async readLatestJob(
    planId: string,
    kind: PlanReconciliationKind,
  ): Promise<PlanReconciliationJobRecord | undefined> {
    return [...this.jobs.values()]
      .filter((job) => job.planId === planId && job.kind === kind)
      .at(-1);
  }

  async reopenJob(id: string, updatedAtMs: number): Promise<PlanReconciliationJobRecord> {
    const job: PlanReconciliationJobRecord = {
      ...this.jobs.get(id)!,
      status: "pending",
      lastErrorCode: null,
      completedAtMs: null,
      updatedAtMs,
    };
    this.jobs.set(id, job);
    return job;
  }

  async beginAttempt(id: string, updatedAtMs: number): Promise<PlanReconciliationJobRecord> {
    const current = this.jobs.get(id)!;
    const job: PlanReconciliationJobRecord = {
      ...current,
      status: current.status === "failed" || current.status === "retrying" ? "retrying" : "running",
      attemptCount: current.attemptCount + 1,
      resumedCount:
        current.resumedCount +
        (current.status === "running" || current.status === "retrying" ? 1 : 0),
      lastResumedAttempt:
        current.status === "running" || current.status === "retrying"
          ? current.attemptCount + 1
          : null,
      lastErrorCode: null,
      updatedAtMs,
      completedAtMs: null,
    };
    this.jobs.set(id, job);
    return job;
  }

  async listRunnable(input: {
    nowMs: number;
    leaseMs: number;
    maxFailures: number;
  }): Promise<readonly PlanReconciliationJobRecord[]> {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          job.status === "pending" ||
          job.status === "retrying" ||
          (job.status === "failed" && job.failureCount < input.maxFailures) ||
          (job.status === "running" && job.updatedAtMs + input.leaseMs <= input.nowMs),
      )
      .sort(
        (left, right) =>
          left.windowStartDateKey - right.windowStartDateKey ||
          left.createdAtMs - right.createdAtMs ||
          left.id.localeCompare(right.id),
      );
  }

  async readNextCleanupTryAtMs(): Promise<number | undefined> {
    return undefined;
  }

  async claim(
    id: string,
    nowMs: number,
    leaseMs: number,
  ): Promise<PlanReconciliationJobRecord | undefined> {
    const job = this.jobs.get(id);
    if (
      job === undefined ||
      job.status === "verified" ||
      (job.status === "running" && job.updatedAtMs + leaseMs > nowMs)
    ) {
      return undefined;
    }
    return this.beginAttempt(id, nowMs);
  }

  async readLatestJobsForLibrary(): Promise<readonly PlanReconciliationJobRecord[]> {
    const latest = new Map<string, PlanReconciliationJobRecord>();
    for (const job of [...this.jobs.values()].sort(
      (left, right) =>
        left.planId.localeCompare(right.planId) ||
        left.kind.localeCompare(right.kind) ||
        right.windowStartDateKey - left.windowStartDateKey ||
        right.windowEndDateKey - left.windowEndDateKey ||
        right.id.localeCompare(left.id),
    )) {
      const key = `${job.planId}:${job.kind}`;
      if (!latest.has(key)) latest.set(key, job);
    }
    return Object.freeze([...latest.values()]);
  }

  async readCleanupBarrier(): Promise<PlanReconciliationJobRecord | undefined> {
    return [...this.jobs.values()]
      .filter((job) => job.kind === "cleanup")
      .sort(
        (left, right) =>
          Number(right.status === "failed") - Number(left.status === "failed") ||
          Number(right.status !== "verified") - Number(left.status !== "verified") ||
          right.createdAtMs - left.createdAtMs ||
          right.id.localeCompare(left.id),
      )[0];
  }

  async reopenFailedCleanups(updatedAtMs: number): Promise<void> {
    for (const job of this.jobs.values()) {
      if (job.kind === "cleanup" && job.status === "failed")
        await this.reopenJob(job.id, updatedAtMs);
    }
  }

  async readLatestJobByWindow(
    planId: string,
    kind: PlanReconciliationKind,
  ): Promise<PlanReconciliationJobRecord | undefined> {
    return [...this.jobs.values()]
      .filter((job) => job.planId === planId && job.kind === kind)
      .sort(
        (left, right) =>
          right.windowStartDateKey - left.windowStartDateKey ||
          right.windowEndDateKey - left.windowEndDateKey ||
          right.id.localeCompare(left.id),
      )[0];
  }

  async failJob(
    id: string,
    errorCode: PlanReconciliationErrorCode,
    updatedAtMs: number,
  ): Promise<PlanReconciliationJobRecord> {
    const current = this.jobs.get(id)!;
    const job = {
      ...current,
      status: "failed" as const,
      failureCount: current.failureCount + 1,
      lastErrorCode: errorCode,
      updatedAtMs,
    };
    this.jobs.set(id, job);
    return job;
  }

  async verifyJob(id: string, updatedAtMs: number): Promise<PlanReconciliationJobRecord> {
    const job = {
      ...this.jobs.get(id)!,
      status: "verified" as const,
      lastResumedAttempt: null,
      lastErrorCode: null,
      updatedAtMs,
      completedAtMs: updatedAtMs,
    };
    this.jobs.set(id, job);
    return job;
  }

  async prepareItem(record: NewPlanReconciliationItem): Promise<PlanReconciliationItemRecord> {
    const existing = [...this.items.values()].find(
      (item) =>
        item.jobId === record.jobId &&
        item.operation === record.operation &&
        item.externalId === record.externalId,
    );
    if (existing !== undefined) {
      if (
        existing.expectedJson !== record.expectedJson ||
        existing.dateKey !== record.dateKey ||
        existing.planWorkoutId !== record.planWorkoutId
      ) {
        const changed: PlanReconciliationItemRecord = {
          ...existing,
          planWorkoutId: record.planWorkoutId,
          dateKey: record.dateKey,
          expectedJson: record.expectedJson,
          status: "pending",
          providerEventId: null,
          lastErrorCode: null,
          updatedAtMs: record.createdAtMs,
          completedAtMs: null,
        };
        this.items.set(existing.id, changed);
        return changed;
      }
      return existing;
    }
    const item: PlanReconciliationItemRecord = {
      ...record,
      status: "pending",
      providerEventId: null,
      attemptCount: 0,
      lastErrorCode: null,
      updatedAtMs: record.createdAtMs,
      completedAtMs: null,
    };
    this.items.set(item.id, item);
    return item;
  }

  async readItems(jobId: string): Promise<readonly PlanReconciliationItemRecord[]> {
    return [...this.items.values()].filter((item) => item.jobId === jobId);
  }

  async startItem(id: string, updatedAtMs: number): Promise<PlanReconciliationItemRecord> {
    const current = this.items.get(id)!;
    const item = {
      ...current,
      status: "running" as const,
      attemptCount: current.attemptCount + 1,
      lastErrorCode: null,
      updatedAtMs,
      completedAtMs: null,
    };
    this.items.set(id, item);
    return item;
  }

  async markItemCreated(id: string, updatedAtMs: number): Promise<PlanReconciliationItemRecord> {
    const item = {
      ...this.items.get(id)!,
      status: "created" as const,
      lastErrorCode: null,
      updatedAtMs,
      completedAtMs: null,
    };
    this.items.set(id, item);
    return item;
  }

  async failItem(
    id: string,
    errorCode: Exclude<PlanReconciliationErrorCode, "calendar-list-failed">,
    updatedAtMs: number,
  ): Promise<PlanReconciliationItemRecord> {
    const item = {
      ...this.items.get(id)!,
      status: "failed" as const,
      lastErrorCode: errorCode,
      updatedAtMs,
    };
    this.items.set(id, item);
    return item;
  }

  async deleteItem(id: string): Promise<void> {
    this.items.delete(id);
  }

  async verifyItem(
    id: string,
    providerEventId: number | null,
    updatedAtMs: number,
  ): Promise<PlanReconciliationItemRecord> {
    const item = {
      ...this.items.get(id)!,
      status: "verified" as const,
      providerEventId,
      lastErrorCode: null,
      updatedAtMs,
      completedAtMs: updatedAtMs,
    };
    this.items.set(id, item);
    return item;
  }
}

class MemoryCalendar implements PlanMirrorCalendarPort {
  readonly events: PlanMirrorEvent[] = [];
  readonly creates: PlanMirrorCreateInput[] = [];
  readonly updates: PlanMirrorUpdateInput[] = [];
  readonly deletes: number[] = [];
  readonly lists: Array<{ readonly startDateKey: number; readonly endDateKey: number }> = [];
  createFailures = 0;
  listFailure = false;
  nextEventId = 100;
  onList: ((call: number) => void) | undefined;

  async listEvents(input: { startDateKey: number; endDateKey: number }) {
    if (this.listFailure) throw new Error("unavailable");
    this.lists.push(input);
    this.onList?.(this.lists.length);
    return this.events.filter(
      (event) => event.dateKey >= input.startDateKey && event.dateKey <= input.endDateKey,
    );
  }

  async createEvent(input: PlanMirrorCreateInput) {
    this.creates.push(input);
    if (this.createFailures > 0) {
      this.createFailures -= 1;
      throw new Error("unavailable");
    }
    const content = JSON.parse(input.structureJson) as Record<string, unknown>;
    this.events.push({
      id: this.nextEventId++,
      dateKey: input.dateKey,
      externalId: input.externalId,
      name: input.name,
      durationS: input.durationS,
      description: typeof content.description === "string" ? content.description : null,
      workoutDoc:
        content.workoutDoc !== null &&
        typeof content.workoutDoc === "object" &&
        !Array.isArray(content.workoutDoc)
          ? (content.workoutDoc as Readonly<Record<string, unknown>>)
          : null,
    });
  }

  async updateEvent(input: PlanMirrorUpdateInput) {
    this.updates.push(input);
    const index = this.events.findIndex((event) => event.id === input.eventId);
    if (index < 0) throw new Error("missing");
    const content = JSON.parse(input.structureJson) as Record<string, unknown>;
    this.events[index] = {
      ...this.events[index]!,
      dateKey: input.dateKey,
      name: input.name,
      durationS: input.durationS,
      description: typeof content.description === "string" ? content.description : null,
      workoutDoc:
        content.workoutDoc !== null &&
        typeof content.workoutDoc === "object" &&
        !Array.isArray(content.workoutDoc)
          ? (content.workoutDoc as Readonly<Record<string, unknown>>)
          : null,
    };
  }

  async deleteEvent(input: { eventId: number }) {
    this.deletes.push(input.eventId);
    const index = this.events.findIndex((event) => event.id === input.eventId);
    if (index < 0) throw new Error("missing");
    this.events.splice(index, 1);
  }
}

function harness() {
  const repository = new MemoryReconciliationRepository();
  const calendar = new MemoryCalendar();
  let id = 10;
  let now = 10;
  return {
    repository,
    calendar,
    deps: {
      repository,
      calendar,
      identity: { newId: () => `01K00000000000000000000${String(id++).padStart(3, "0")}` },
      now: () => now++,
    },
  };
}

describe("Plan reconciler", () => {
  it("projects every accepted activation and reconciliation domain state", async () => {
    const value = harness();
    const base = await value.repository.createOrGetJob({
      id: "01K00000000000000000000201",
      planId: PLAN_ID,
      kind: "mirror",
      windowStartDateKey: 20260825,
      windowEndDateKey: 20260831,
      createdAtMs: 1,
    });
    const states: Array<readonly [PlanReconciliationJobRecord, string]> = [
      [base, "activation-local"],
      [{ ...base, status: "running", attemptCount: 1 }, "reconcile-running"],
      [
        {
          ...base,
          status: "failed",
          attemptCount: 1,
          failureCount: 1,
          lastErrorCode: "calendar-create-failed",
        },
        "reconcile-failed",
      ],
      [{ ...base, status: "retrying", attemptCount: 2, failureCount: 1 }, "reconcile-retrying"],
      [
        {
          ...base,
          status: "failed",
          attemptCount: 2,
          failureCount: 2,
          lastErrorCode: "calendar-create-failed",
        },
        "reconcile-failed-again",
      ],
      [
        { ...base, status: "running", attemptCount: 2, resumedCount: 1, lastResumedAttempt: 2 },
        "reconcile-crash-resume",
      ],
      [{ ...base, status: "verified", attemptCount: 1, completedAtMs: 2 }, "reconcile-verified"],
    ];
    for (const [job, expected] of states) {
      expect((await projectPlanReconciliation(value.repository, job)).state).toBe(expected);
    }
  });

  it("cleanup preserves today and other Plans while deleting every duplicate tomorrow onward", async () => {
    const value = harness();
    const ownToday = planMirrorExternalId(PLAN_ID, "01K00000000000000000000101");
    const ownTomorrow = planMirrorExternalId(PLAN_ID, "01K00000000000000000000102");
    const otherTomorrow = planMirrorExternalId(OTHER_PLAN_ID, "01K00000000000000000000103");
    value.calendar.events.push(
      { id: 1, dateKey: 20260825, externalId: ownToday },
      { id: 2, dateKey: 20260826, externalId: ownTomorrow },
      { id: 3, dateKey: 20260826, externalId: ownTomorrow },
      { id: 4, dateKey: 20260826, externalId: otherTomorrow },
      { id: 5, dateKey: 20260826, externalId: null },
    );
    const result = await cleanupPlanMirror(
      {
        planId: PLAN_ID,
        todayDateKey: 20260825,
        endDateKey: 20260831,
      },
      value.deps,
    );
    expect(result).toMatchObject({ state: "reconcile-verified", created: 1, total: 1 });
    expect(value.calendar.deletes).toEqual([2, 3]);
    expect(value.calendar.events.map((event) => event.id)).toEqual([1, 4, 5]);
  });
});
