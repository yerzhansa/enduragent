import { moveFocus } from "../focus-landing";

export function focusDropped(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || (active as HTMLButtonElement).disabled;
}

export function freeCoachFocusTarget(
  coach: boolean,
  rowShown: boolean,
  trigger: HTMLElement | null,
): HTMLElement | null {
  if (coach) {
    return document.querySelector<HTMLElement>(
      '[data-setup-panel="ai-picker"] [data-lane="enduragent-free"]',
    );
  }
  if (!rowShown) return trigger;
  return document.querySelector<HTMLElement>(
    '[data-provider="enduragent-free"] [data-free-coach-actions] button:not(:disabled)',
  );
}

const RETURN_FOCUS_FOR_MS = 3_000;

function focusable(element: HTMLElement | null): element is HTMLElement {
  return element?.isConnected === true && (element as HTMLButtonElement).disabled !== true;
}

function onPage(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

export function returnFocusWhenReady(
  target: () => HTMLElement | null,
  fallback: () => HTMLElement | null = () => null,
): () => void {
  const started = performance.now();
  let frame = 0;
  const stop = (): void => {
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", stop, true);
  };
  const attempt = (): void => {
    const held = fallback();
    const next = target();
    const active = document.activeElement;
    if (focusDropped() || (held !== null && active === held)) {
      if (focusable(next)) moveFocus(next, { leaving: held });
      else if (onPage() && focusable(held)) moveFocus(held);
    } else if (active !== next) {
      stop();
      return;
    }
    if (performance.now() - started < RETURN_FOCUS_FOR_MS) {
      frame = requestAnimationFrame(attempt);
      return;
    }
    if (focusDropped() && focusable(held)) moveFocus(held);
    stop();
  };
  document.addEventListener("pointerdown", stop, true);
  attempt();
  return stop;
}
