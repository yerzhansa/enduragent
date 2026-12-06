import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreparedChange } from "@enduragent/engine";
import {
  openWorkoutChangeSets,
  type WorkoutChangeSets,
} from "../src/workout-change-sets/service.js";
import { openWorkoutChangeSetsWhenReachable } from "../src/workout-change-sets/reachable.js";
import type { CalendarClient } from "../src/workout-change-sets/calendar.js";

const add: PreparedChange = {
  kind: "add",
  sport: "cycling",
  date: "1998-09-08",
  name: "Easy ride",
  durationSeconds: 3000,
  description: "Easy effort",
  effort: "Easy",
  structure: null,
  trainingLoad: null,
};
const roots: string[] = [];
const services: WorkoutChangeSets[] = [];

function calendar() {
  let reachable = true;
  let accountChecks = 0;
  const unreachable = {
    ok: false as const,
    error: { kind: "Network" as const, message: "offline" },
  };
  const client: CalendarClient = {
    athlete: {
      get: async () => {
        accountChecks += 1;
        return reachable ? { ok: true, value: { id: "fictional-account" } } : unreachable;
      },
    },
    events: {
      get: async () => unreachable,
      list: async () => (reachable ? { ok: true, value: [] } : unreachable),
      create: async () => unreachable,
      update: async () => unreachable,
      delete: async () => unreachable,
    },
  };
  return {
    client,
    accountChecks: () => accountChecks,
    goOffline() {
      reachable = false;
    },
    comeBack() {
      reachable = true;
    },
  };
}

async function dataDirectory(): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), "workout-reachable-"));
  roots.push(dataDir);
  return dataDir;
}

async function start(dataDir: string, fake: ReturnType<typeof calendar>) {
  const opens = vi.fn(() =>
    openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" }),
  );
  const unavailable = vi.fn();
  const service = await openWorkoutChangeSetsWhenReachable(opens, unavailable);
  services.push(service);
  return { service, opens, unavailable };
}

async function stageReview(service: WorkoutChangeSets, turnId: string): Promise<void> {
  await service.preparation.readPending({ chatId: "chat" });
  expect(
    await service.preparation.prepare({
      chatId: "chat",
      turnId,
      preparation: { kind: "complete", changes: [add] },
    }),
  ).toEqual({ kind: "prepared", changeCount: 1 });
  await service.preparation.settleTurn({ chatId: "chat", turnId, outcome: "commit" });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("1998-09-07T12:00:00Z"));
});
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  vi.useRealTimers();
});

describe("workout change sets when intervals.icu is unreachable at start", () => {
  it("returns the opened service itself when intervals.icu answers at start", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    let opened: WorkoutChangeSets | undefined;
    const service = await openWorkoutChangeSetsWhenReachable(
      () =>
        openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" }).then(
          (service) => (opened = service),
        ),
      () => {
        throw new Error("intervals.icu answered at start");
      },
    );
    services.push(service);

    expect(service).toBe(opened);
  });

  it("still refuses to start while another process holds the approval store", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    const holder = await openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" });
    services.push(holder);
    const unavailable = vi.fn();

    await expect(
      openWorkoutChangeSetsWhenReachable(
        () => openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" }),
        unavailable,
      ),
    ).rejects.toThrow("writer lock");
    expect(unavailable).not.toHaveBeenCalled();
  });

  it("starts while intervals.icu is down and connects on the first use after it returns", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    fake.goOffline();

    const { service, opens, unavailable } = await start(dataDir, fake);

    expect(unavailable).toHaveBeenCalledTimes(1);
    expect(unavailable.mock.calls[0]?.[0]).toMatchObject({ reason: "cannotVerify" });
    await expect(service.preparation.readPending({ chatId: "chat" })).rejects.toMatchObject({
      reason: "cannotVerify",
    });
    expect(opens).toHaveBeenCalledTimes(2);

    fake.comeBack();
    await stageReview(service, "turn-after-recovery");

    expect(opens).toHaveBeenCalledTimes(3);
    const review = await service.review({ chatId: "chat", language: "en" });
    expect(review?.text).toContain("Easy ride");
  });

  it("finishes a turn and answers reviews without reaching intervals.icu while it is down", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    fake.goOffline();
    const { service, opens } = await start(dataDir, fake);
    const checksAtStart = fake.accountChecks();

    await expect(
      service.preparation.prepare({
        chatId: "chat",
        turnId: "turn-down",
        preparation: { kind: "incomplete", reason: "The calendar could not be read." },
      }),
    ).resolves.toEqual({ kind: "incomplete", message: "The calendar could not be read." });
    await expect(
      service.preparation.settleTurn({ chatId: "chat", turnId: "turn-down", outcome: "abandon" }),
    ).resolves.toBeUndefined();
    await expect(service.review({ chatId: "chat", language: "en" })).resolves.toBeNull();
    await expect(
      service.acknowledgeDelivery({ chatId: "chat", delivery: "delivery" }),
    ).resolves.toBeNull();

    expect(fake.accountChecks()).toBe(checksAtStart);
    expect(opens).toHaveBeenCalledTimes(1);
  });

  it("refuses a complete proposal while intervals.icu is still down", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    fake.goOffline();
    const { service } = await start(dataDir, fake);

    await expect(
      service.preparation.prepare({
        chatId: "chat",
        turnId: "turn-down",
        preparation: { kind: "complete", changes: [add] },
      }),
    ).resolves.toEqual({ kind: "refused", message: "The calendar account cannot be verified." });
  });

  it("shows a review that was waiting for approval before the restart once it reconnects", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    const before = await openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" });
    await stageReview(before, "turn-before-restart");
    const shown = await before.review({ chatId: "chat", language: "en" });
    await before.acknowledgeDelivery({ chatId: "chat", delivery: shown!.handle!, language: "en" });
    await before.close();
    fake.goOffline();
    const { service } = await start(dataDir, fake);

    await expect(
      service.review({ chatId: "chat", language: "en", redisplay: true }),
    ).resolves.toBeNull();
    fake.comeBack();
    await service.preparation.readPending({ chatId: "chat" });

    const review = await service.review({ chatId: "chat", language: "en" });
    expect(review?.text).toContain("Easy ride");
  });

  it("applies a /start discard made during the outage once it reconnects", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    const before = await openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" });
    await stageReview(before, "turn-before-restart");
    await before.close();
    fake.goOffline();
    const { service } = await start(dataDir, fake);

    await service.discard({ chatId: "chat" });
    fake.comeBack();
    await service.preparation.readPending({ chatId: "chat" });

    await expect(service.review({ chatId: "chat", language: "en" })).resolves.toBeNull();
  });

  it("tries again on the next use when a kept discard fails as it reconnects", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    fake.goOffline();
    let failDiscard = true;
    const opens = vi.fn(async (): Promise<WorkoutChangeSets> => {
      const opened = await openWorkoutChangeSets({ dataDir, client: fake.client, timezone: "UTC" });
      if (!failDiscard) return opened;
      failDiscard = false;
      return {
        ...opened,
        discard: async () => {
          throw new Error("synthetic disk full");
        },
      };
    });
    const service = await openWorkoutChangeSetsWhenReachable(opens, vi.fn());
    services.push(service);
    await service.discard({ chatId: "chat" });
    fake.comeBack();

    await expect(service.preparation.readPending({ chatId: "chat" })).rejects.toThrow(
      "synthetic disk full",
    );
    await expect(service.preparation.readPending({ chatId: "chat" })).resolves.toMatchObject({
      kind: "none",
    });
    expect(opens).toHaveBeenCalledTimes(3);
  });

  it("opens once for calls that arrive while it is connecting", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    fake.goOffline();
    const { service, opens } = await start(dataDir, fake);
    fake.comeBack();

    const pending = await Promise.all([
      service.preparation.readPending({ chatId: "chat" }),
      service.preparation.readPending({ chatId: "other-chat" }),
    ]);

    expect(pending.map((set) => set.kind)).toEqual(["none", "none"]);
    expect(opens).toHaveBeenCalledTimes(2);
  });

  it("closes without reaching intervals.icu and refuses use afterwards", async () => {
    const dataDir = await dataDirectory();
    const fake = calendar();
    fake.goOffline();
    const { service, opens } = await start(dataDir, fake);
    fake.comeBack();

    await service.close();

    await expect(service.preparation.readPending({ chatId: "chat" })).rejects.toThrow(
      "Workout approval service is closed.",
    );
    expect(opens).toHaveBeenCalledTimes(1);
  });
});
