import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDesktopCoachClientProvider } from "../src/coach-client";
import {
  createManualSyncController,
  type ManualSyncViewState,
} from "../src/training-context/manual-sync";
import { createTrainingSyncCoordinator } from "../src/training-sync";
import { startFakeCoachSocket, type FakeCoachReply } from "./fake-coach-socket";

type Answer = "published" | "failed" | "partial" | "keyless" | "dropped" | "unverified";

const EMPTY = { total: 0, visible: 0, restrictions: [], other: 0 };
const AT_1_12 = new Date(1998, 7, 20, 13, 12).getTime();
const AT_1_40 = new Date(1998, 7, 20, 13, 40).getTime();
const AT_2_05 = new Date(1998, 7, 20, 14, 5).getTime();
const SETS_THE_TIME: ReadonlyArray<readonly [Answer, string]> = [
  ["partial", "partial"],
  ["keyless", "not-in-use"],
];
const LEAVES_THE_TIME: ReadonlyArray<readonly [Answer, string]> = [
  ["dropped", "indeterminate"],
  ["unverified", "protocol"],
];

function answer(kind: Answer, reply: FakeCoachReply): void {
  if (kind === "dropped") {
    reply.drop();
    return;
  }
  if (kind !== "unverified") {
    reply.progress({ phase: "started", completed: 0, total: 1 });
    reply.progress({ phase: "completed", completed: 1, total: 1 });
  }
  reply.result({
    schemaVersion: 1,
    ...(kind === "keyless" ? { backfill: "skipped-no-credential" } : {}),
    published: kind === "published" || kind === "partial",
    referenceSucceeded: kind === "published" || kind === "keyless",
    requests: { store: 0, reference: 0, total: 0 },
    droppedActivities: { overall: EMPTY, recent7Days: EMPTY },
  });
}

async function coachAnswering(answers: Answer[]) {
  const coach = await startFakeCoachSocket((method, reply) => {
    if (method === "sync") answer(answers.shift() ?? "published", reply);
  });
  const clients = createDesktopCoachClientProvider();
  const coordinator = createTrainingSyncCoordinator({
    clients,
    refreshTrainingContext: async () => {},
    intervalsSignInSaved: () => true,
  });
  return {
    coordinator,
    async syncAt(ms: number, quiet = false) {
      vi.setSystemTime(ms);
      await coordinator.request({ quiet });
    },
    async close() {
      coordinator.dispose();
      await clients.close();
      await coach.close();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the time of the last failed sync", () => {
  it("is kept through the next sync and cleared once a sync succeeds", async () => {
    const coach = await coachAnswering(["failed", "failed", "published"]);
    try {
      expect(coach.coordinator.lastFailedAtMs()).toBeNull();
      await coach.syncAt(AT_1_12);
      expect(coach.coordinator.getState()).toMatchObject({ status: "failed", kind: "operation" });
      expect(coach.coordinator.lastFailedAtMs()).toBe(AT_1_12);

      vi.setSystemTime(AT_1_40);
      const retry = coach.coordinator.request();
      expect(coach.coordinator.getState().status).toBe("queued");
      expect(coach.coordinator.lastFailedAtMs(), "a retry still running").toBe(AT_1_12);
      await retry;
      expect(coach.coordinator.lastFailedAtMs()).toBe(AT_1_40);

      await coach.syncAt(AT_2_05);
      expect(coach.coordinator.getState()).toMatchObject({ status: "succeeded" });
      expect(coach.coordinator.lastFailedAtMs()).toBeNull();
    } finally {
      await coach.close();
    }
  });

  it.each(SETS_THE_TIME)("is set by a %s sync", async (reply, kind) => {
    const coach = await coachAnswering([reply]);
    try {
      await coach.syncAt(AT_1_12);
      expect(coach.coordinator.getState()).toMatchObject({ status: "failed", kind });
      expect(coach.coordinator.lastFailedAtMs()).toBe(AT_1_12);
    } finally {
      await coach.close();
    }
  });

  it.each(LEAVES_THE_TIME)("stays as it was after a %s sync", async (reply, kind) => {
    const coach = await coachAnswering(["failed", reply]);
    try {
      await coach.syncAt(AT_1_12);
      await coach.syncAt(AT_1_40);
      expect(coach.coordinator.getState()).toMatchObject({ status: "failed", kind });
      expect(coach.coordinator.lastFailedAtMs()).toBe(AT_1_12);
    } finally {
      await coach.close();
    }
  });

  it("is not set by a quiet sync that failed, and is cleared by one that succeeded", async () => {
    const coach = await coachAnswering(["failed", "failed", "failed", "published"]);
    try {
      await coach.syncAt(AT_1_12, true);
      expect(coach.coordinator.getState()).toEqual({ status: "idle" });
      expect(coach.coordinator.lastFailedAtMs()).toBeNull();

      await coach.syncAt(AT_1_40);
      await coach.syncAt(AT_2_05, true);
      expect(coach.coordinator.getState()).toMatchObject({ status: "failed", operation: 2 });
      expect(coach.coordinator.lastFailedAtMs(), "a quiet failure after a failure").toBe(AT_1_40);

      await coach.syncAt(AT_2_05, true);
      expect(coach.coordinator.getState()).toMatchObject({ status: "succeeded" });
      expect(coach.coordinator.lastFailedAtMs()).toBeNull();
    } finally {
      await coach.close();
    }
  });

  it("reaches the sync view until a sync succeeds", async () => {
    const coach = await coachAnswering(["failed", "published"]);
    const views: ManualSyncViewState[] = [];
    const manual = createManualSyncController({
      coordinator: coach.coordinator,
      view: { render: (state) => views.push(state), restoreKeyboardFocus: vi.fn() },
    });
    try {
      expect(views.at(-1)).not.toHaveProperty("failedAtMs");
      vi.setSystemTime(AT_1_12);
      await manual.activate("pointer");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(views.at(-1)).toMatchObject({ tone: "failure", failedAtMs: AT_1_12 });

      vi.setSystemTime(AT_1_40);
      const retry = manual.activate("pointer");
      expect(views.at(-1)).toMatchObject({ busy: true, failedAtMs: AT_1_12 });
      await retry;
      expect(views.at(-1)).toMatchObject({ tone: "success" });
      expect(views.at(-1)).not.toHaveProperty("failedAtMs");
    } finally {
      manual.dispose();
      await coach.close();
    }
  });
});
