import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import { archiveMessagesAfter } from "../src/agent/memory-flush.js";

function user(content: string): ModelMessage {
  return { role: "user", content };
}

function coach(content: string): ModelMessage {
  return { role: "assistant", content };
}

describe("archiveMessagesAfter", () => {
  it("returns the whole archive when nothing is pending in memory", () => {
    const archive = [user("a"), coach("b")];
    expect(archiveMessagesAfter([], archive)).toEqual(archive);
  });

  it("returns only the archived messages written after the last pending one", () => {
    const archive = [
      user("summary"),
      user("kept"),
      coach("kept-reply"),
      user("new"),
      coach("new-reply"),
    ];
    expect(archiveMessagesAfter([user("old"), coach("kept-reply")], archive)).toEqual([
      user("new"),
      coach("new-reply"),
    ]);
  });

  it("returns the whole archive when the last pending message is not in it", () => {
    const archive = [user("summary"), user("new")];
    expect(archiveMessagesAfter([coach("dropped")], archive)).toEqual(archive);
  });

  it("cuts after the first match so a repeated message is resent rather than lost", () => {
    const archive = [coach("ok"), user("between"), coach("ok"), user("after")];
    expect(archiveMessagesAfter([coach("ok")], archive)).toEqual([
      user("between"),
      coach("ok"),
      user("after"),
    ]);
  });
});
