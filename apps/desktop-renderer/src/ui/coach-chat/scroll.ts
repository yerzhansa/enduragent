const AT_END = 2;
export const PILL_HEIGHT = 48;
const NEAR_TOP = 200;

export interface ConversationScroll {
  follow(): void;
  check(): void;
  show(row: Element): void;
  reveal(row: Element): void;
  bringIntoView(element: Element): void;
  stop(): void;
}

export function keepScroll(input: {
  readonly view: HTMLElement;
  readonly content: HTMLElement;
  readonly following: (following: boolean) => void;
  readonly jump: (shown: boolean) => void;
  readonly nearTop: () => void;
  readonly choosingAi?: () => boolean;
}): ConversationScroll {
  const { view, content } = input;
  let following = true;
  let revealed = false;
  let held: { readonly row: Element; readonly top: number } | null = null;
  let lastTop = view.scrollTop;
  let lastSize = "";

  const size = (): string => `${view.clientWidth} ${view.clientHeight}`;

  const topOf = (row: Element): number =>
    row.getBoundingClientRect().top - view.getBoundingClientRect().top;

  const firstShownRow = (): Element | undefined => {
    const all = content.children;
    let from = 0;
    let to = all.length;
    while (from < to) {
      const middle = (from + to) >> 1;
      const row = all[middle];
      if (row !== undefined && topOf(row) + row.clientHeight > 0) to = middle;
      else from = middle + 1;
    }
    while (all[from]?.hasAttribute("data-divider") === true) from += 1;
    return all[from];
  };

  const hold = (): void => {
    const row = following ? undefined : firstShownRow();
    held = row === undefined ? null : { row, top: topOf(row) };
  };

  const settled = (): void => {
    lastTop = view.scrollTop;
    lastSize = size();
    input.following(following || revealed);
    const below = view.scrollHeight - view.scrollTop - view.clientHeight;
    input.jump(!following && below > PILL_HEIGHT && input.choosingAi?.() !== true);
    if (view.scrollTop < NEAR_TOP) input.nearTop();
  };

  const check = (): void => {
    if (view.clientHeight === 0) return;
    if (following) view.scrollTop = view.scrollHeight;
    else if (held?.row.isConnected === true) view.scrollTop += topOf(held.row) - held.top;
    else hold();
    settled();
  };

  const onScroll = (): void => {
    if (view.clientHeight === 0 || view.scrollTop === lastTop) return;
    if (size() !== lastSize) {
      check();
      return;
    }
    revealed = false;
    const below = view.scrollHeight - view.scrollTop - view.clientHeight;
    if (below <= AT_END) following = true;
    else if (view.scrollTop < lastTop) following = false;
    hold();
    settled();
  };

  const sizes = new ResizeObserver(check);
  sizes.observe(view);
  sizes.observe(content);
  view.addEventListener("scroll", onScroll, { passive: true });

  return {
    follow() {
      following = true;
      revealed = false;
      check();
    },
    check,
    show(row) {
      following = false;
      revealed = false;
      view.scrollTop += topOf(row);
      hold();
      settled();
    },
    reveal(row) {
      check();
      const top = topOf(row);
      if ((!following && !revealed) || (top >= 0 && top < view.clientHeight - PILL_HEIGHT)) return;
      following = false;
      revealed = true;
      view.scrollTop += top;
      hold();
      settled();
    },
    bringIntoView(element) {
      if (view.clientHeight === 0) return;
      check();
      const top = topOf(element);
      const { height } = element.getBoundingClientRect();
      if (top >= 0 && top + height <= view.clientHeight - PILL_HEIGHT) return;
      const free = view.clientHeight - height;
      view.scrollTop += top - Math.max(0, Math.min(free / 2, free - PILL_HEIGHT));
      following = view.scrollHeight - view.scrollTop - view.clientHeight <= AT_END;
      revealed = false;
      hold();
      settled();
    },
    stop() {
      sizes.disconnect();
      view.removeEventListener("scroll", onScroll);
    },
  };
}
