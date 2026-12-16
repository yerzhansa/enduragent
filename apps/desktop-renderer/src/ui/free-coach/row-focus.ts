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
