import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepScroll } from "../src/ui/coach-chat/scroll";

function scrolledView(size = { height: 600, content: 1_200 }): HTMLElement {
  const view = document.createElement("div");
  let top = 600;
  const within = (value: number): number =>
    Math.max(0, Math.min(value, size.content - size.height));
  Object.defineProperties(view, {
    clientHeight: { get: () => size.height },
    clientWidth: { value: 800 },
    scrollHeight: { get: () => size.content },
    scrollTop: {
      get: () => (top = within(top)),
      set: (value: number) => {
        top = within(value);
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
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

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

function scrolled() {
  const size = { height: 600, content: 1_200 };
  const view = scrolledView(size);
  const content = document.body.appendChild(document.createElement("div"));
  const row = content.appendChild(document.createElement("div"));
  Object.defineProperty(row, "clientHeight", { value: 900 });
  row.getBoundingClientRect = () => ({ top: 100 - view.scrollTop }) as DOMRect;
  const following: boolean[] = [];
  const scroll = keepScroll({
    view,
    content,
    following: (value) => following.push(value),
    jump: () => undefined,
    nearTop: () => undefined,
  });
  scroll.check();
  const scrollTo = (top: number): void => {
    view.scrollTop = top;
    view.dispatchEvent(new Event("scroll"));
  };
  return { size, view, row, following, scroll, scrollTo };
}

describe("bringing the Draft's button into view", () => {
  function withButton(top: number) {
    const place = scrolled();
    const button = document.createElement("button");
    button.getBoundingClientRect = () =>
      ({ top: top - place.view.scrollTop, height: 36 }) as DOMRect;
    return { ...place, button };
  }

  it("keeps the new place when the rows change before the scroll event", () => {
    const { size, view, row, scroll, scrollTo, button } = withButton(900);
    size.content = 2_000;
    scrollTo(0);
    scroll.bringIntoView(button);
    expect(view.scrollTop).toBe(618);
    scroll.check();
    view.dispatchEvent(new Event("scroll"));
    expect(view.scrollTop).toBe(618);
    size.content += 200;
    row.getBoundingClientRect = () => ({ top: 300 - view.scrollTop }) as DOMRect;
    scroll.check();
    expect(view.scrollTop).toBe(818);
    scroll.stop();
  });

  it("follows the end when that is where the button is", () => {
    const { view, following, scroll, scrollTo, button } = withButton(1_127);
    scrollTo(0);
    scroll.bringIntoView(button);
    expect(view.scrollTop).toBe(600);
    expect(following.at(-1)).toBe(true);
    scroll.stop();
  });

  it("clears the fade in a log too short to centre the button", () => {
    const { size, view, scroll, scrollTo, button } = withButton(900);
    size.height = 100;
    scrollTo(0);
    scroll.bringIntoView(button);
    expect(view.scrollTop).toBe(884);
    scroll.stop();
  });

  it("does not move when the button is already clear of the fade", () => {
    const { view, scroll, scrollTo, button } = withButton(700);
    scrollTo(300);
    scroll.bringIntoView(button);
    expect(view.scrollTop).toBe(300);
    scroll.stop();
  });
});
