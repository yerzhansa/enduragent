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

describe("following the newest item after the log changes size", () => {
  it("follows again when the log grows down to the end", () => {
    const { size, view, following, scroll, scrollTo } = scrolled();
    scrollTo(300);
    scrollTo(579);
    expect(following.at(-1)).toBe(false);
    size.height += 58;
    scroll.check();
    expect(following.at(-1)).toBe(true);
    size.content += 200;
    scroll.check();
    expect(view.scrollTop).toBe(size.content - size.height);
    scroll.stop();
  });

  it("holds the athlete's place when the log grows but does not reach the end", () => {
    const { size, view, following, scroll, scrollTo } = scrolled();
    scrollTo(300);
    size.height += 58;
    scroll.check();
    size.content += 200;
    scroll.check();
    expect(following.at(-1)).toBe(false);
    expect(view.scrollTop).toBe(300);
    scroll.stop();
  });

  it("keeps a revealed message in place when the log grows down to the end", () => {
    const { size, view, row, scroll } = scrolled();
    row.getBoundingClientRect = () => ({ top: 860 - view.scrollTop }) as DOMRect;
    size.content = 1_500;
    scroll.reveal(row);
    expect(view.scrollTop).toBe(860);
    size.height += 58;
    scroll.check();
    expect(view.scrollTop).toBe(size.content - size.height);
    size.content += 200;
    scroll.check();
    expect(view.scrollTop).toBe(860);
    scroll.stop();
  });

  it("stays on a row the athlete asked for when the log grows down to the end", () => {
    const { size, view, row, following, scroll } = scrolled();
    row.getBoundingClientRect = () => ({ top: 580 - view.scrollTop }) as DOMRect;
    scroll.show(row);
    expect(view.scrollTop).toBe(580);
    size.height += 58;
    scroll.check();
    expect(view.scrollTop).toBe(size.content - size.height);
    expect(following.at(-1)).toBe(false);
    size.content += 200;
    scroll.check();
    expect(view.scrollTop).toBe(580);
    scroll.stop();
  });

  it("does not start to follow when the content gets shorter down to the end", () => {
    const { size, view, following, scroll, scrollTo } = scrolled();
    scrollTo(300);
    size.content = 900;
    scroll.check();
    expect(view.scrollTop).toBe(300);
    expect(following.at(-1)).toBe(false);
    size.content = 1_200;
    scroll.check();
    expect(view.scrollTop).toBe(300);
    scroll.stop();
  });

  it("holds the athlete's row when the content shrinks and grows back before a check", () => {
    const { size, view, following, scroll, scrollTo } = scrolled();
    scrollTo(500);
    size.content = 700;
    expect(view.scrollTop).toBe(100);
    size.content = 1_200;
    scroll.check();
    expect(view.scrollTop).toBe(500);
    expect(following.at(-1)).toBe(false);
    scroll.stop();
  });

  it("goes on following when a resize moves the view up before the rows settle", () => {
    const { size, view, following, scroll } = scrolled();
    size.height = 400;
    size.content = 2_000;
    view.scrollTop = 380;
    view.dispatchEvent(new Event("scroll"));
    expect(following.at(-1)).toBe(true);
    expect(view.scrollTop).toBe(1_600);
    scroll.stop();
  });

  it("goes on following when content above the end goes away", () => {
    const { size, view, following, scroll } = scrolled();
    size.content = 900;
    scroll.check();
    expect(following.at(-1)).toBe(true);
    expect(view.scrollTop).toBe(300);
    scroll.stop();
  });

  it("holds the athlete's place across a visit to another page", () => {
    const { size, view, scroll, scrollTo } = scrolled();
    scrollTo(300);
    size.height = 0;
    scroll.check();
    view.scrollTop = 0;
    size.height = 600;
    scroll.check();
    expect(view.scrollTop).toBe(300);
    scroll.stop();
  });
});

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

  it("does not move when the button is already clear of the fade", () => {
    const { view, scroll, scrollTo, button } = withButton(700);
    scrollTo(300);
    scroll.bringIntoView(button);
    expect(view.scrollTop).toBe(300);
    scroll.stop();
  });
});
