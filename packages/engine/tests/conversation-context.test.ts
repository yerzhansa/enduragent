import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  chooseCompactionRange,
  cutAllowedAfter,
  earlierConversationMessage,
  fitTail,
  formatDayRange,
  type ContextEntry,
  type ContextEpisode,
  type ConversationContextSnapshot,
} from "../src/agent/conversation-context.js";

function turn(seq: number, tokens = 100, localDay = "1998-03-02"): ContextEntry {
  return {
    seq,
    kind: "turn",
    localDay,
    tokens,
    messages: [
      { role: "user", content: `question ${seq}` },
      { role: "assistant", content: `answer ${seq}` },
    ],
    facts: { athleteText: `question ${seq}` },
  };
}

function toolTurn(seq: number, tokens: number): ContextEntry {
  const messages: ModelMessage[] = [
    { role: "user", content: `question ${seq}` },
    {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: `call-${seq}`, toolName: "get_activity", input: {} },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: `call-${seq}`,
          toolName: "get_activity",
          output: { type: "text", value: "ride" },
        },
      ],
    },
    { role: "assistant", content: `answer ${seq}` },
  ];
  return { ...turn(seq, tokens), messages };
}

function requested(seq: number, id: string, settled: boolean, tokens = 100): ContextEntry {
  return {
    ...turn(seq, tokens),
    kind: "decision-requested",
    decision: { id, settled },
    facts: { decision: `Pick a ride (${settled ? "answered" : "still open"})` },
  };
}

function settledBy(seq: number, id: string, tokens = 20): ContextEntry {
  return {
    seq,
    kind: "decision-settled",
    localDay: "1998-03-02",
    tokens,
    messages: [{ role: "assistant", content: `settled ${id}` }],
    decision: { id, settled: true },
    facts: {},
  };
}

function snapshot(
  tail: ContextEntry[],
  episodes: ContextEpisode[] = [],
): ConversationContextSnapshot {
  return { originSeq: 1, flushedThroughSeq: 0, episodes, tail };
}

function episode(firstSeq: number, lastSeq: number, text: string, day = "1998-03-02") {
  return { firstSeq, lastSeq, firstDay: day, lastDay: day, text };
}

describe("compaction cut points", () => {
  it("a compaction cut never splits a decision pair or a turn", () => {
    const paired = snapshot([
      turn(1, 1_000),
      turn(2, 1_000),
      requested(3, "pair", true, 1_000),
      turn(4, 1_000),
      settledBy(5, "pair", 1_000),
      ...Array.from({ length: 7 }, (_, index) => turn(index + 6, 1_000)),
    ]);
    const allowed = cutAllowedAfter(paired.tail);
    expect(allowed.slice(0, 6)).toEqual([true, true, false, false, true, true]);
    const range = chooseCompactionRange(paired, 18_000);
    expect(range?.entries.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5]);

    const withTools = snapshot([
      toolTurn(1, 5_000),
      ...Array.from({ length: 7 }, (_, i) => turn(i + 2, 100)),
    ]);
    const toolRange = chooseCompactionRange(withTools, 2_000);
    expect(toolRange?.entries).toEqual([withTools.tail[0]]);
    expect(toolRange?.entries[0]?.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);
  });

  it("a question that stays open does not stop compaction after the conversation went on", () => {
    const asked = [turn(1, 1_000), turn(2, 1_000), requested(3, "open", false, 1_000)];
    expect(cutAllowedAfter(asked)).toEqual([true, true, false]);
    const later = Array.from({ length: 9 }, (_, index) => turn(index + 4, 1_000));
    expect(chooseCompactionRange(snapshot([...asked, ...later]), 4_000)?.lastSeq).toBe(4);
  });

  it("keeps the 6 newest turns word for word", () => {
    const tail = Array.from({ length: 8 }, (_, index) => turn(index + 1, 5_000));
    const range = chooseCompactionRange(snapshot(tail), 10_000);
    expect(range?.entries.map((entry) => entry.seq)).toEqual([1, 2]);
    expect(chooseCompactionRange(snapshot(tail.slice(2)), 10_000)).toBeUndefined();
  });

  it("takes the oldest entries until what remains is at most half the tail budget", () => {
    const tail = Array.from({ length: 20 }, (_, index) => turn(index + 1, 1_000));
    const range = chooseCompactionRange(snapshot(tail), 20_000);
    expect(range).toMatchObject({ firstSeq: 1, lastSeq: 10, tokens: 10_000 });
  });

  it("never takes more than one tail budget into a single episode", () => {
    const tail = Array.from({ length: 60 }, (_, index) => turn(index + 1, 1_000));
    const range = chooseCompactionRange(snapshot(tail), 10_000);
    expect(range).toMatchObject({ firstSeq: 1, lastSeq: 10, tokens: 10_000 });
  });

  it("starts the next range right after the newest episode", () => {
    const tail = Array.from({ length: 20 }, (_, index) => turn(index + 41, 1_000));
    const range = chooseCompactionRange(snapshot(tail, [episode(1, 40, "Earlier.")]), 20_000);
    expect(range).toMatchObject({ firstSeq: 41, lastSeq: 50 });
  });
});

describe("the tail sent with one request", () => {
  it("drops whole oldest entries for this request only and never strands a settle line", () => {
    const tail = [
      turn(1, 1_000),
      requested(2, "pair", true, 1_000),
      settledBy(3, "pair", 1_000),
      turn(4, 1_000),
    ];
    expect(fitTail(tail, 4_000)).toEqual(tail);
    expect(fitTail(tail, 3_000).map((entry) => entry.seq)).toEqual([2, 3, 4]);
    expect(fitTail(tail, 2_500).map((entry) => entry.seq)).toEqual([4]);
    expect(fitTail(tail, 500).map((entry) => entry.seq)).toEqual([4]);
  });
});

describe("earlier conversation message", () => {
  it("formats date ranges", () => {
    expect(formatDayRange("1998-11-24", "1998-12-02")).toBe("24 Nov – 2 Dec 1998");
    expect(formatDayRange("1998-12-05", "1998-12-05")).toBe("5 Dec 1998");
    expect(formatDayRange("1998-12-30", "1999-01-02")).toBe("30 Dec 1998 – 2 Jan 1999");
  });

  it("holds the newest episodes that fit, oldest first, each headed by its dates", () => {
    const long = "x".repeat(10_000);
    const message = earlierConversationMessage([
      episode(1, 10, "First stretch.", "1998-03-01"),
      episode(11, 20, long, "1998-03-02"),
      episode(21, 30, "Third stretch.", "1998-03-03"),
      episode(31, 40, "Fourth stretch.", "1998-03-04"),
    ]);
    expect(message?.role).toBe("system");
    expect(message?.content).toBe(
      "[Earlier in this conversation]\n\n[3 Mar 1998]\nThird stretch.\n\n[4 Mar 1998]\nFourth stretch.",
    );
    expect(earlierConversationMessage([])).toBeUndefined();
  });
});
