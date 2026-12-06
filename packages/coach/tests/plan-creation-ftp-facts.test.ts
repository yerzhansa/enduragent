import { describe, expect, it, onTestFinished } from "vitest";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations, type MigratorStore, type SqlStore } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  landIcuEstimate,
  landIcuRideSettings,
} from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createStoredFtpFacts } from "../src/plan-creation-ftp-facts.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import { FITNESS_INPUTS, fillPlanCreation } from "./helpers/plan-creation-v2.js";

const TODAY = 19980105;
const RIDE = { id: 77, ftp: null, indoorFtp: null, updated: "1998-01-01T08:00:00.000+00:00" };

async function openStore(): Promise<SqlStore & MigratorStore> {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(() => store.close());
  return store;
}

function facts(store: SqlStore, connected = true) {
  return createStoredFtpFacts({
    store,
    athleteId: () => "i1998",
    connected: () => connected,
    todayDateKey: () => TODAY,
  });
}

describe("FTP facts from the store", () => {
  it("says not connected without reading intervals.icu's FTP", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, { ...RIDE, ftp: 281 });

    await expect(facts(store, false).read()).resolves.toEqual({ kind: "not-connected" });
  });

  it("carries the Ride FTP intervals.icu holds", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, { ...RIDE, ftp: 281 });
    await landIcuEstimate(store, 19980104, 276);

    await expect(facts(store).read()).resolves.toEqual({ kind: "has-ftp", watts: 281 });
  });

  it("says there are no Ride settings when none have landed", async () => {
    const store = await openStore();
    await landIcuEstimate(store, 19980104, 276);

    await expect(facts(store).read()).resolves.toEqual({ kind: "no-ride-settings" });
  });

  it("has no FTP and no estimate when Ride settings hold no FTP and no eFTP landed", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, RIDE);

    await expect(facts(store).read()).resolves.toEqual({ kind: "no-ftp", estimateWatts: null });
  });

  it("uses the latest wellness eFTP, rounded once to whole watts", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, RIDE);
    await landIcuEstimate(store, 19971220, 290);
    await landIcuEstimate(store, 19980104, 275.6);

    await expect(facts(store).read()).resolves.toEqual({ kind: "no-ftp", estimateWatts: 276 });
  });

  it("ignores an eFTP from before Activity review's 180-day window", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, RIDE);
    await landIcuEstimate(store, 19970709, 276);

    await expect(facts(store).read()).resolves.toEqual({ kind: "no-ftp", estimateWatts: null });
  });

  it("reads an unreadable FTP record as no FTP known, keeping the estimate", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, RIDE);
    await landIcuEstimate(store, 19980104, 276);
    await store.run("DROP TABLE ftp_accepted");

    await expect(facts(store).read()).resolves.toEqual({ kind: "no-ftp", estimateWatts: 276 });
  });

  it("reads unreadable wellness as no estimate", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, RIDE);
    await store.run("DROP TABLE wellness");

    await expect(facts(store).read()).resolves.toEqual({ kind: "no-ftp", estimateWatts: null });
  });
});

describe("Plan creation with the stored FTP facts", () => {
  async function filled(store: SqlStore & MigratorStore) {
    let sequence = 100;
    const host = createPlanCreationOperations({
      store,
      repository: createPlanCreationRepository(store),
      identity: {
        deviceId: async () => "ftp-facts-device",
        newUlid: () => String(++sequence).padStart(26, "0"),
        hlcStamp: () => ({ physicalMs: 883_958_400_000, counter: sequence }),
      },
      crypto: globalThis.crypto,
      eventCandidates: { read: async () => [] },
      eventSources: { read: async () => [] },
      calendarConnected: () => true,
      ftp: { athleteId: () => "i1998" },
      today: () => "1998-01-05",
      todayDateKey: () => TODAY,
      now: () => 883_958_400_000,
    });
    return fillPlanCreation(host, FITNESS_INPUTS, () => `command-${++sequence}`);
  }

  it("shows the rounded eFTP and builds the Draft on it when no FTP is chosen", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, RIDE);
    await landIcuEstimate(store, 19980104, 275.6);

    const card = await filled(store);

    expect(card.ftp).toEqual({ kind: "estimate", watts: 276 });
    expect(card.overrides).toEqual({});
    expect(card.draft?.input.overrides.ftp).toEqual({ kind: "eftp", watts: 276 });
    expect(card.draft?.ftp).toBe(276);
  });

  it("builds the Draft on intervals.icu's Ride FTP when it has one", async () => {
    const store = await openStore();
    await landIcuRideSettings(store, { ...RIDE, ftp: 281 });
    await landIcuEstimate(store, 19980104, 276);

    const card = await filled(store);

    expect(card.ftp).toEqual({ kind: "intervals", watts: 281 });
    expect(card.draft?.input.overrides.ftp).toEqual({ kind: "intervals-ftp" });
    expect(card.draft?.ftp).toBe(281);
  });
});
