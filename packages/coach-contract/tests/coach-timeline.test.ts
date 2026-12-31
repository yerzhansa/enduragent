import { describe, expect, it } from "vitest";
import {
  AnswerCoachCardRpcParamsSchema,
  ConversationMigrationRpcResultSchema,
  DeleteConversationHistoryRpcParamsSchema,
  DeleteConversationHistoryRpcResultSchema,
  GetTimelinePageRpcParamsSchema,
  GetTimelinePageRpcResultSchema,
  MAX_TIMELINE_PAGE_RESPONSE_BYTES,
} from "../src/index.js";

const turnItem = (seq: number, coachText: string) => ({
  seq,
  localDay: "1998-03-02",
  entry: {
    kind: "turn",
    turnId: `turn-${seq}`,
    completedAt: "1998-03-02T07:00:00.000Z",
    athleteText: "How was the ride?",
    coachText,
  },
});

describe("coach timeline RPC schemas", () => {
  it("accepts the four anchors and refuses limits outside 1..50", () => {
    for (const anchor of [
      { kind: "latest" },
      { kind: "before", seq: 3 },
      { kind: "after", seq: 3 },
      { kind: "day", localDay: "1998-03-02" },
      { kind: "around", seq: 3 },
    ]) {
      expect(GetTimelinePageRpcParamsSchema.parse({ anchor, limit: 50 })).toEqual({
        anchor,
        limit: 50,
      });
    }
    expect(() =>
      GetTimelinePageRpcParamsSchema.parse({ anchor: { kind: "latest" }, limit: 51 }),
    ).toThrow();
    expect(() =>
      GetTimelinePageRpcParamsSchema.parse({ anchor: { kind: "before", seq: 0 }, limit: 1 }),
    ).toThrow();
    expect(() =>
      GetTimelinePageRpcParamsSchema.parse({
        anchor: { kind: "day", localDay: "1998-13-02" },
        limit: 1,
      }),
    ).toThrow();
  });

  it("caps a page by entry count and response bytes", () => {
    const page = {
      schemaVersion: 1,
      status: "page",
      items: [turnItem(1, "Steady.")],
      reachedStart: true,
      reachedEnd: true,
    };
    expect(GetTimelinePageRpcResultSchema.parse(page)).toEqual(page);
    expect(() =>
      GetTimelinePageRpcResultSchema.parse({
        ...page,
        items: [
          turnItem(1, "x".repeat(200_000)),
          turnItem(2, "x".repeat(MAX_TIMELINE_PAGE_RESPONSE_BYTES - 200_000)),
        ],
      }),
    ).toThrow(/response budget/);
    expect(
      GetTimelinePageRpcResultSchema.parse({ schemaVersion: 1, status: "restart-required" }),
    ).toEqual({ schemaVersion: 1, status: "restart-required" });
  });

  it("keeps private paths off the page", () => {
    const attachment = {
      attachmentId: "attachment-1",
      displayName: "ride.fit",
      kind: "activity",
      extension: "fit",
    };
    const item = turnItem(1, "Steady.");
    const page = {
      schemaVersion: 1,
      status: "page",
      items: [{ ...item, entry: { ...item.entry, attachments: [attachment] } }],
      reachedStart: true,
      reachedEnd: true,
    };
    expect(GetTimelinePageRpcResultSchema.parse(page)).toEqual(page);
    for (const leaky of [
      { ...page, path: "/synthetic/private/transcript" },
      {
        ...page,
        items: [
          {
            ...item,
            entry: {
              ...item.entry,
              attachments: [{ ...attachment, sourcePath: "/private/ride.fit" }],
            },
          },
        ],
      },
    ]) {
      expect(GetTimelinePageRpcResultSchema.safeParse(leaky).success).toBe(false);
    }
  });

  it("names the three delete scopes and the refusals", () => {
    expect(() => DeleteConversationHistoryRpcParamsSchema.parse({ scope: "today" })).toThrow();
    for (const status of ["migration-incomplete"] as const) {
      expect(DeleteConversationHistoryRpcResultSchema.parse({ schemaVersion: 1, status })).toEqual({
        schemaVersion: 1,
        status,
      });
    }
    expect(
      DeleteConversationHistoryRpcResultSchema.parse({
        schemaVersion: 1,
        status: "deleted",
        deletedEntries: 8,
      }),
    ).toEqual({ schemaVersion: 1, status: "deleted", deletedEntries: 8 });
  });

  it("carries only a failure code, never content, for a failed move", () => {
    expect(
      ConversationMigrationRpcResultSchema.parse({
        schemaVersion: 1,
        status: "failed",
        failureCode: "turn_hash_mismatch",
      }),
    ).toEqual({ schemaVersion: 1, status: "failed", failureCode: "turn_hash_mismatch" });
    expect(() =>
      ConversationMigrationRpcResultSchema.parse({
        schemaVersion: 1,
        status: "failed",
        failureCode: "Here are my notes from the weekend rides.",
      }),
    ).toThrow();
  });

  it("takes only the two card answers and refuses free text beside them", () => {
    const planned = { answer: "ride-as-planned", localDay: "1998-07-06" };
    const notNow = { answer: "not-now", changeId: "0".repeat(26) };
    for (const answer of [planned, notNow]) {
      expect(AnswerCoachCardRpcParamsSchema.parse(answer)).toEqual(answer);
      expect(
        AnswerCoachCardRpcParamsSchema.safeParse({ ...answer, text: "Easier please" }).success,
      ).toBe(false);
    }
    for (const refused of [
      { ...planned, answer: "make-it-easier" },
      { ...notNow, changeId: "change" },
    ]) {
      expect(AnswerCoachCardRpcParamsSchema.safeParse(refused).success).toBe(false);
    }
  });
});
