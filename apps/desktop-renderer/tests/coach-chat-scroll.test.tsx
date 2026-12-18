import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepScroll } from "../src/ui/coach-chat/scroll";

function scrolledView(): HTMLElement {
  const view = document.createElement("div");
  let top = 600;
  Object.defineProperties(view, {
    clientHeight: { value: 600 },
    clientWidth: { value: 800 },
    scrollHeight: { value: 1_200 },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    },
  });
  return view;
}

function scrollUp(view: HTMLElement): void {
  view.scrollTop = 0;
  view.dispatchEvent(new Event("scroll"));
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Jump to latest in the conversation", () => {
  it.each([
    ["shows after the athlete scrolls up", false, true],
    ["stays hidden while an AI choice is open", true, false],
  ])("%s", (_, choosing, shown) => {
    const view = scrolledView();
    const jumps: boolean[] = [];
    const scroll = keepScroll({
      view,
      content: document.createElement("div"),
      following: () => undefined,
      jump: (value) => jumps.push(value),
      nearTop: () => undefined,
      choosingAi: () => choosing,
    });
    scroll.check();
    scrollUp(view);
    expect(jumps.at(-1)).toBe(shown);
    scroll.stop();
  });
});
