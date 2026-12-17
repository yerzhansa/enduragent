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

export function returnFocusWhenReady(
  target: () => HTMLElement | null,
  fallback: () => HTMLElement | null = () => null,
): () => void {
  const started = performance.now();
  let frame = 0;
  const attempt = (): void => {
    const held = fallback();
    const active = document.activeElement;
    if (!focusDropped() && (held === null || active !== held)) return;
    const next = target();
    if (focusable(next)) {
      next.focus();
      if (document.activeElement === next) return;
    }
    if (focusDropped() && focusable(held)) held.focus();
    if (performance.now() - started < RETURN_FOCUS_FOR_MS) frame = requestAnimationFrame(attempt);
  };
  attempt();
  return () => cancelAnimationFrame(frame);
}
