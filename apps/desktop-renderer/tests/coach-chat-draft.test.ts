import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDraft, DRAFT_KEY } from "../src/coach-chat/draft";
import { memoryStorage } from "./coach-chat-harness";

function open(storage = memoryStorage()) {
  const saves: string[] = [];
  let shown = "";
  const coach: { save: (text: string) => Promise<void> | void } = { save: () => {} };
  const draft = createDraft({
    storage,
    save: async (text) => {
      saves.push(text);
      await coach.save(text);
    },
    show: (text) => (shown = text),
  });
  return { coach, draft, saves, storage, shown: () => shown };
}

const offline = (): never => {
  throw new Error("no connection");
};
const afterTyping = (): Promise<unknown> => vi.advanceTimersByTimeAsync(300);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the text that is not sent", () => {
  it("shows the saved text and saves what the athlete types", async () => {
    const { draft, saves, shown, storage } = open();
    draft.saved("Saved before");
    expect(shown()).toBe("Saved before");
    draft.type("Saved before, and more");
    draft.type("Saved before, and more.");
    expect(saves).toEqual([]);
    await afterTyping();
    expect(saves).toEqual(["Saved before, and more."]);
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("unsent text survives a page change and a lost save", async () => {
    const before = open();
    before.coach.save = offline;
    before.draft.saved("");
    before.draft.type("Is my knee pain normal?");
    await afterTyping();
    before.draft.close();

    const after = open(before.storage);
    expect(after.shown()).toBe("Is my knee pain normal?");
    after.draft.saved("an older text");
    expect(after.shown()).toBe("Is my knee pain normal?");
    await afterTyping();
    expect(after.saves).toEqual(["Is my knee pain normal?"]);
    expect(after.storage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("saves the text again when the connection returns", async () => {
    const { coach, draft, saves, shown } = open();
    draft.saved("");
    coach.save = offline;
    draft.type("Text");
    await afterTyping();
    coach.save = () => {};
    draft.saved("");
    await afterTyping();
    expect(shown()).toBe("Text");
    expect(saves).toEqual(["Text", "Text"]);
  });

  it("keeps text that was typed before the saved text arrived, also after a restart", async () => {
    const before = open();
    before.draft.type("typed while loading");
    before.draft.close();
    const { draft, saves, shown } = open(before.storage);
    draft.saved("Saved before");
    expect(shown()).toBe("Saved before\n\ntyped while loading");
    await afterTyping();
    expect(saves).toEqual(["Saved before\n\ntyped while loading"]);
  });

  it("saves the newest text when the athlete types during a save", async () => {
    const { coach, draft, saves } = open();
    draft.saved("");
    let done: () => void = () => {};
    coach.save = () => new Promise<void>((resolve) => (done = resolve));
    draft.type("one");
    await afterTyping();
    draft.type("one two");
    await afterTyping();
    expect(saves).toEqual(["one"]);
    done();
    await afterTyping();
    expect(saves).toEqual(["one", "one two"]);
  });

  it("does not bring sent text back after a restart", () => {
    const before = open();
    before.draft.saved("");
    before.draft.type("Sent");
    before.draft.type("");
    before.draft.close();
    const after = open(before.storage);
    after.draft.saved("Sent");
    expect(after.shown()).toBe("");
  });

  it("adds text below the text that is there", () => {
    const { draft, shown } = open();
    draft.saved("");
    draft.add("What do you think about Tuesday?");
    expect(shown()).toBe("What do you think about Tuesday?");
    draft.add("And Friday?");
    expect(shown()).toBe("What do you think about Tuesday?\n\nAnd Friday?");
  });

  it("saves the text again when a sent file emptied the saved text", async () => {
    const { draft, saves, shown } = open();
    draft.saved("");
    draft.type("The next question");
    await afterTyping();
    draft.saved("");
    expect(shown()).toBe("The next question");
    await afterTyping();
    expect(saves).toEqual(["The next question", "The next question"]);
  });

  it("works when the window cannot store anything", async () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const { draft, saves, shown } = open(storage);
    draft.saved("");
    draft.type("Text");
    await afterTyping();
    expect(shown()).toBe("Text");
    expect(saves).toEqual(["Text"]);
  });
});
