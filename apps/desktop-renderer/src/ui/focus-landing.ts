export interface FocusFrom {
  readonly landing?: boolean | Element | null;
  readonly pressedIn?: Element | null;
  readonly leaving?: Element | null;
}

const PRESSABLE = [
  "button",
  "a[href]",
  "summary",
  'input[type="button"]',
  'input[type="submit"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
].join(", ");

const TEXT_ENTRY = [
  "textarea",
  "[contenteditable]",
  'input:not([type="radio"], [type="checkbox"], [type="button"], [type="submit"], [type="range"])',
].join(", ");

let landing: Element | null = null;
let pressed: Element | null = null;

function press(event: Event): void {
  if (!(event.target instanceof Node && landing?.contains(event.target) === true)) landing = null;
  pressed = event.target instanceof Element ? event.target.closest(PRESSABLE) : null;
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", press, true);
  document.addEventListener("click", press, true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.key === " ") press(event);
    },
    true,
  );
  document.addEventListener(
    "focusin",
    (event) => {
      if (event.target !== pressed) pressed = null;
      if (event.target !== landing) landing = null;
    },
    true,
  );
}

function focusLost(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body || !active.isConnected) {
    return true;
  }
  if (active.matches(":disabled")) return true;
  return typeof active.checkVisibility === "function" && !active.checkVisibility();
}

export function mayTakeFocus(from: FocusFrom = {}): boolean {
  if (focusLost()) return true;
  const active = document.activeElement;
  if (from.leaving?.contains(active) === true) return true;
  const within = from.landing;
  if (
    active === landing &&
    (within === true || (within instanceof Element && within.contains(active)))
  ) {
    return true;
  }
  return active === pressed && from.pressedIn?.contains(active) === true;
}

export function landFocus(target: HTMLElement | null, options?: FocusOptions): void {
  if (target === null) return;
  target.focus(options);
  if (document.activeElement === target && !target.matches(TEXT_ENTRY)) landing = target;
}

export function moveFocus(
  target: HTMLElement | null,
  from: FocusFrom = {},
  options?: FocusOptions,
): void {
  if (target !== null && mayTakeFocus(from)) landFocus(target, options);
}

export function followFocus(
  target: HTMLElement | null,
  within: Element | null = null,
  options?: FocusOptions,
): void {
  moveFocus(
    target,
    { landing: true, pressedIn: target?.ownerDocument.body ?? null, leaving: within },
    options,
  );
}

const HOLD = "data-focus-hold";

export function holdFocus(
  leaving: HTMLElement,
  log = leaving.closest<HTMLElement>('[role="log"]'),
): void {
  if (log === null || !mayTakeFocus({ leaving })) return;
  log.setAttribute(HOLD, "");
  log.addEventListener("blur", () => log.removeAttribute(HOLD), { once: true });
  landFocus(log, { preventScroll: true });
}

const resets = new Set<() => void>();

export function onFocusLandingReset(reset: () => void): void {
  resets.add(reset);
}

export function resetFocusLanding(): void {
  landing = null;
  pressed = null;
  for (const reset of resets) reset();
}
