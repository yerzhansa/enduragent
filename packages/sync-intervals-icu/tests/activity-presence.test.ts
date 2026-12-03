import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, type ArchiveManager } from "@enduragent/kernel/archive";
import type { HttpRequest, HttpResponse } from "@enduragent/kernel/ports";
import type { SyncBudget } from "@enduragent/kernel/store";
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

function budget(maxRequests = 100): SyncBudget {
  return {
    signal: new AbortController().signal,
    clock: { monotonicNow: () => 0 },
    deadlineMonotonicMs: 1_000_000,
    perRequestTimeoutMs: 30_000,
    maxRequests,
    maxArtifacts: 100,
  };
}

function presence(answer: (id: string) => HttpResponse | Promise<HttpResponse>) {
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

  it("keeps an activity it can read but not land as present without a ride", async () => {
    const { confirm } = presence((id) => json({ id }));
    expect(await confirm(["i900001"], budget())).toEqual([
      { kind: "present", externalId: "i900001", platform: null },
    ]);
  });

  it.each<readonly [string, () => HttpResponse | Promise<HttpResponse>, string]>([
    ["a server error", () => json({ status: 500, error: "Server Error" }, 500), "status"],
    ["a refused key", () => json({ status: 401, error: "Unauthorized" }, 401), "status"],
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

  it("leaves the ids past its request budget unconfirmed", async () => {
    const { asked, confirm } = presence((id) => observedDeletedActivityAnswer(id));
    const answers = await confirm(["i900001", "i900002"], budget(1));
    expect(asked).toEqual(["i900001"]);
    expect(answers).toEqual([
      { kind: "deleted", externalId: "i900001" },
      { kind: "unconfirmed", externalId: "i900002", reason: "budget" },
    ]);
  });
});
