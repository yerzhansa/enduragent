import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, type ArchiveManager } from "@enduragent/kernel/archive";
import type { HttpRequest, HttpResponse } from "@enduragent/kernel/ports";
import {
  createPhysicalRequestLedger,
  type PhysicalRequestLedger,
  type SyncBudget,
} from "@enduragent/kernel/store";
import { ANALYTICS_CURVE_REQUESTS } from "../src/analytics-curves.js";
import { createActivityPresenceCheck, isActivityNotFound } from "../src/index.js";
import { observedDeletedActivityAnswer } from "./fixtures/deleted-activity-answer.js";
import { typedInActivity } from "./fixtures/typed-in-activity.js";

const json = (value: unknown, status = 200): HttpResponse => ({
  status,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(JSON.stringify(value)),
});

function archive(): ArchiveManager {
  return {
    async writeSnapshot(value, when) {
      const address = createHash("sha256").update(canonicalJson(value)).digest("hex");
      return { address, relPath: `${when.epochSeconds}/${address}.json.gz`, deduped: false };
    },
    async writeArtifact() {
      throw new Error("unused");
    },
    async readSnapshot() {
      throw new Error("unused");
    },
    async has() {
      return false;
    },
    async readArtifact() {
      throw new Error("unused");
    },
    async quarantine() {
      throw new Error("unused");
    },
  };
}

function budget(signal = new AbortController().signal): SyncBudget {
  return {
    signal,
    clock: { monotonicNow: () => 0 },
    deadlineMonotonicMs: 1_000_000,
    perRequestTimeoutMs: 30_000,
    maxRequests: 1,
    maxArtifacts: 100,
  };
}

function presence(
  answer: (id: string) => HttpResponse | Promise<HttpResponse>,
  attemptLedger?: PhysicalRequestLedger,
) {
  const asked: string[] = [];
  const check = createActivityPresenceCheck({
    athleteId: "synthetic-athlete",
    historyNewestDate: "1998-12-31",
    minRequestIntervalMs: 250,
    httpFactory: () => ({
      async fetch(request: HttpRequest) {
        const id = decodeURIComponent(new URL(request.url).pathname.split("/").at(-1) ?? "");
        asked.push(id);
        return answer(id);
      },
    }),
    archive: archive(),
    wallClock: { now: () => Date.UTC(1998, 0, 1) },
    sleep: async () => {},
    acl: {
      activity: (row) => row,
      streams: (value) => value as Record<string, unknown>,
      assertClean() {},
    },
    ...(attemptLedger === undefined ? {} : { attemptLedger }),
  });
  return { asked, confirm: check.confirmActivities };
}

describe("asking intervals.icu whether an activity still exists", () => {
  it("reads the observed answer for a deleted activity as not found, for that id only", () => {
    const answer = observedDeletedActivityAnswer("i900001");
    expect(
      answer.body.byteLength,
      "the observed body: 46 bytes for i1, 54 for a 10-character id",
    ).toBe(44 + "i900001".length);
    expect(isActivityNotFound(answer, "i900001")).toBe(true);
    expect(isActivityNotFound(answer, "i900002"), "a not-found answer for another id").toBe(false);
    expect(isActivityNotFound({ ...answer, status: 200 }, "i900001")).toBe(false);
    expect(isActivityNotFound(json({ status: 404, error: "Not Found" }, 404), "i900001")).toBe(
      false,
    );
    expect(
      isActivityNotFound(
        { status: 404, headers: { "content-type": "text/html" }, body: answer.body },
        "i900001",
      ),
      "the same body sent as HTML",
    ).toBe(false);
  });

  it("answers deleted, present with the landed ride on its new date, or unconfirmed, per id", async () => {
    const moved = typedInActivity("i900002", "1998-03-01");
    const { asked, confirm } = presence((id) => {
      if (id === "i900001") return observedDeletedActivityAnswer(id);
      if (id === "i900002") return json(moved);
      return json({ ...moved, id: "i900009" });
    });

    const answers = await confirm(["i900001", "i900002", "i900003"], budget());

    expect(asked).toEqual(["i900001", "i900002", "i900003"]);
    expect(answers[0]).toEqual({ kind: "deleted", externalId: "i900001" });
    expect(answers[1]).toMatchObject({
      kind: "present",
      externalId: "i900002",
      platform: {
        source: "intervals-icu",
        activity_id: "i900002",
        activity: { start_date_local: "1998-03-01T07:30:00" },
      },
    });
    expect(answers[2], "an answer about another activity").toEqual({
      kind: "unconfirmed",
      externalId: "i900003",
      reason: "answer",
    });
  });

  it("reads an activity whose id comes back as a number as present", async () => {
    const { confirm } = presence(() =>
      json({ ...typedInActivity("900001", "1998-03-01"), id: 900001 }),
    );
    expect(await confirm(["900001"], budget())).toMatchObject([
      { kind: "present", externalId: "900001" },
    ]);
  });

  it("keeps an activity it can read but not land as present without a ride", async () => {
    const { confirm } = presence((id) => json({ id }));
    expect(await confirm(["i900001"], budget())).toEqual([
      { kind: "present", externalId: "i900001", platform: null },
    ]);
  });

  it.each<readonly [string, () => HttpResponse, string]>([
    ["a server error", () => json({ status: 500, error: "Server Error" }, 500), "status"],
    ["a refused key", () => json({ status: 401, error: "Unauthorized" }, 401), "status"],
    ["a forbidden activity", () => json({ status: 403, error: "Forbidden" }, 403), "status"],
    [
      "the deleted answer as HTML",
      () => ({
        ...observedDeletedActivityAnswer("i900001"),
        headers: { "content-type": "text/html" },
      }),
      "not-found-shape",
    ],
    [
      "a 404 that does not name the activity",
      () => json({ status: 404, error: "Not Found" }, 404),
      "not-found-shape",
    ],
  ])("leaves an id unconfirmed after %s and goes on to the next", async (_case, fail, reason) => {
    const { asked, confirm } = presence((id) =>
      id === "i900001" ? fail() : observedDeletedActivityAnswer(id),
    );
    const answers = await confirm(["i900001", "i900002"], budget());
    expect(asked, "the ids it asked about").toEqual(["i900001", "i900002"]);
    expect(answers).toEqual([
      { kind: "unconfirmed", externalId: "i900001", reason },
      { kind: "deleted", externalId: "i900002" },
    ]);
  });

  it.each<readonly [string, () => HttpResponse | Promise<HttpResponse>, string]>([
    ["a rate limit", () => json({ status: 429, error: "Too Many Requests" }, 429), "rate-limited"],
    ["a request that throws", () => Promise.reject(new Error("synthetic timeout")), "request"],
  ])("stops asking after %s and leaves every id unconfirmed", async (_case, fail, reason) => {
    const { asked, confirm } = presence(fail);
    const answers = await confirm(["i900001", "i900002"], budget());
    expect(asked, "the ids it asked about").toEqual(["i900001"]);
    expect(answers).toEqual([
      { kind: "unconfirmed", externalId: "i900001", reason },
      { kind: "unconfirmed", externalId: "i900002", reason },
    ]);
  });

  it("asks about more ids than the sync's per-requester budget, and asks nothing once the sync is cancelled", async () => {
    const { asked, confirm } = presence((id) => observedDeletedActivityAnswer(id));
    expect(await confirm(["i900001", "i900002"], budget())).toEqual([
      { kind: "deleted", externalId: "i900001" },
      { kind: "deleted", externalId: "i900002" },
    ]);
    const cancelled = new AbortController();
    cancelled.abort();
    expect(await confirm(["i900003"], budget(cancelled.signal))).toEqual([
      { kind: "unconfirmed", externalId: "i900003", reason: "budget" },
    ]);
    expect(asked).toEqual(["i900001", "i900002"]);
  });

  it("reads a request the sync's cancel cut off as the budget, and stops asking", async () => {
    const cancel = new AbortController();
    const { asked, confirm } = presence(() => {
      cancel.abort();
      return Promise.reject(new Error("synthetic abort"));
    });
    expect(await confirm(["i900001", "i900002"], budget(cancel.signal))).toEqual([
      { kind: "unconfirmed", externalId: "i900001", reason: "budget" },
      { kind: "unconfirmed", externalId: "i900002", reason: "budget" },
    ]);
    expect(asked).toEqual(["i900001"]);
  });

  it("asks about nothing, and spends nothing, when fewer requests are left than the analytics curves need", async () => {
    const ledger = createPhysicalRequestLedger({ storeLimit: 64, legacyLimit: 15, totalLimit: 79 });
    for (let used = 0; used < 61; used += 1) ledger.charge("store", "store:streams");
    const { asked, confirm } = presence((id) => observedDeletedActivityAnswer(id), ledger);

    expect(await confirm(["i900001"], budget())).toEqual([
      { kind: "unconfirmed", externalId: "i900001", reason: "budget" },
    ]);
    expect(asked).toEqual([]);
    expect(ledger.tryReserve("store", "store:streams", 3), "the 3 requests left").not.toBeNull();
  });

  it.each<readonly [string, number, readonly string[]]>([
    ["with 5 requests left asks about 1 ride", 5, ["i900001"]],
    ["with 4 requests left asks about none", 4, []],
  ])("keeps room for the analytics curves: %s", async (_case, left, askedIds) => {
    const ledger = createPhysicalRequestLedger({ storeLimit: 64, legacyLimit: 15, totalLimit: 79 });
    for (let used = 0; used < 64 - left; used += 1) ledger.charge("store", "store:streams");
    const { asked, confirm } = presence((id) => observedDeletedActivityAnswer(id), ledger);

    const answers = await confirm(["i900001", "i900002"], budget());

    expect(asked).toEqual(askedIds);
    expect(answers.filter((answer) => answer.kind === "unconfirmed")).toEqual(
      ["i900001", "i900002"]
        .filter((id) => !askedIds.includes(id))
        .map((externalId) => ({ kind: "unconfirmed", externalId, reason: "budget" })),
    );
    const curves = ledger.tryReserve("store", "store:analytics-curves", ANALYTICS_CURVE_REQUESTS);
    expect(curves, "the analytics curves' requests after the checks").not.toBeNull();
  });
});
