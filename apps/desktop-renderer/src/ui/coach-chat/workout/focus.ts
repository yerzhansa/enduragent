import { focusLost } from "../../focus-landing";

const HOLD = "data-focus-hold";

let owed: { readonly cardId: string; readonly hold: HTMLElement | null } | null = null;

const lineOf = (cardId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-workout-line="${CSS.escape(cardId)}"]`);

function hold(card: HTMLElement): HTMLElement | null {
  const log = card.closest<HTMLElement>('[role="log"]');
  if (log === null) return null;
  log.setAttribute(HOLD, "");
  log.addEventListener("blur", () => log.removeAttribute(HOLD), { once: true });
  log.focus({ preventScroll: true });
  return log;
}

export function handOffFocus(cardId: string, card: HTMLElement): void {
  const line = lineOf(cardId);
  if (line !== null) {
    owed = null;
    line.focus();
    return;
  }
  owed = { cardId, hold: hold(card) };
}

export function takeOwedFocus(cardId: string, line: HTMLElement | null): void {
  if (owed?.cardId !== cardId || line === null) return;
  const { hold } = owed;
  owed = null;
  if (focusLost() || (hold !== null && document.activeElement === hold)) line.focus();
}
