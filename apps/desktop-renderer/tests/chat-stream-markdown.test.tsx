import { renderLocalized as render } from "./language-harness";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatStreamBuffer } from "../src/state/chat-stream";
import { CoachMessage } from "../src/ui/chat/CoachMessage";

const REPLY = [
  "## Easy rides this week",
  "",
  "- Coffee-stop spin",
  "- Flat riverside roll",
  "",
  "1. Check the format",
  "2. Check the list",
  "",
  "Read more at [example.com](https://example.com).",
].join("\n");

describe("streaming coach reply", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("paints formatted markdown, not raw markers, as deltas arrive", () => {
    const buffer = createChatStreamBuffer();
    const host = document.createElement("div");
    buffer.attach("m1", host);

    buffer.append("m1", "## Easy rides this week\n\n");
    buffer.append("m1", "- Coffee-stop spin\n");
    vi.advanceTimersToNextFrame();

    expect(host.querySelector("h2")?.textContent).toBe("Easy rides this week");
    expect(host.querySelectorAll("li")).toHaveLength(1);
    expect(host.textContent).not.toContain("##");
  });

  it("paints at most once per animation frame however many deltas arrive", () => {
    const buffer = createChatStreamBuffer();
    const host = document.createElement("div");
    buffer.attach("m1", host);
    const painted = vi.spyOn(host, "replaceChildren");

    for (const word of "One easy spin before the long ride".split(" ")) {
      buffer.append("m1", `${word} `);
    }
    expect(painted).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    expect(painted).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("One easy spin before the long ride ");
  });

  it.each([
    ["a list marker", "- Coffee-stop spin\n-", "- Coffee-stop spin\n- Flat roll"],
    ["a heading marker", "Intro line\n##", "Intro line\n## Plan"],
    ["a marker with trailing space", "- Coffee-stop spin\n- ", "- Coffee-stop spin\n- Flat roll"],
  ])("holds back %s until its content arrives", (_label, partial, complete) => {
    const buffer = createChatStreamBuffer();
    const host = document.createElement("div");
    buffer.attach("m1", host);

    buffer.set("m1", partial);
    vi.advanceTimersToNextFrame();
    expect(host.textContent).not.toMatch(/[-#]\s*$/u);
    expect(host.querySelector("h2")).toBeNull();

    buffer.set("m1", complete);
    vi.advanceTimersToNextFrame();
    const finished = render(<CoachMessage text={complete} />);
    expect(host.innerHTML).toBe(finished.container.firstElementChild?.innerHTML);
  });

  it("produces the same markup as the finished reply", () => {
    const buffer = createChatStreamBuffer();
    const host = document.createElement("div");
    buffer.attach("m1", host);
    for (let index = 0; index < REPLY.length; index += 7) {
      buffer.append("m1", REPLY.slice(index, index + 7));
      vi.advanceTimersToNextFrame();
    }

    const finished = render(<CoachMessage text={REPLY} />);
    expect(host.innerHTML).toBe(finished.container.firstElementChild?.innerHTML);
  });

  it("stops painting a reply whose host detached or was retained out", () => {
    const buffer = createChatStreamBuffer();
    const host = document.createElement("div");
    buffer.attach("m1", host);
    buffer.attach("m1", null);
    buffer.append("m1", "Partial");
    vi.advanceTimersToNextFrame();
    expect(host.textContent).toBe("");

    buffer.attach("m1", host);
    expect(host.textContent).toBe("Partial");
    buffer.append("m1", " reply");
    buffer.retain(new Set());
    vi.advanceTimersToNextFrame();
    expect(host.textContent).toBe("Partial");
  });
});
