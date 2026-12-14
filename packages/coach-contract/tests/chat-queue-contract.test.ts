import { describe, expect, it } from "vitest";
import { ChatQueueSnapshotSchema, PROTOCOL_VERSION } from "../src/index.js";

describe("chat queue contract", () => {
  it("ships protocol 42", () => {
    expect(PROTOCOL_VERSION).toBe(42);
  });

  it("requires exact FIFO positions, unique submission ids, and a head-owned recovery claim", () => {
    const item = {
      queuedMessageId: "queued-1",
      messageId: "message-1",
      submissionId: "submission-1",
      text: "Hello",
      kind: "ordinary" as const,
      attachmentIds: ["attachment-1"],
      position: 0,
      restored: true,
    };
    expect(
      ChatQueueSnapshotSchema.parse({ schemaVersion: 1, revision: 3, items: [item] }),
    ).toMatchObject({ revision: 3, items: [{ restored: true }] });
    expect(() =>
      ChatQueueSnapshotSchema.parse({
        schemaVersion: 1,
        revision: 3,
        items: [item, { ...item, queuedMessageId: "queued-2", position: 2 }],
      }),
    ).toThrow();
    expect(() =>
      ChatQueueSnapshotSchema.parse({
        schemaVersion: 1,
        revision: 3,
        items: [
          item,
          {
            ...item,
            queuedMessageId: "queued-2",
            submissionId: "submission-2",
            position: 1,
          },
        ],
      }),
    ).toThrow(/message ids must be unique/u);
    expect(() =>
      ChatQueueSnapshotSchema.parse({
        schemaVersion: 1,
        revision: 3,
        items: [item],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["other"],
          turnId: "turn-1",
          status: "retry-required",
        },
      }),
    ).toThrow();
  });
});
