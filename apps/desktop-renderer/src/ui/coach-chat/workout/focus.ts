import { moveFocus } from "../../focus-landing";

const HOLD = "data-focus-hold";

let owed: string | null = null;

const lineOf = (cardId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-workout-line="${CSS.escape(cardId)}"]`);

function hold(card: HTMLElement): void {
  const log = card.closest<HTMLElement>('[role="log"]');
  if (log === null) return;
  log.setAttribute(HOLD, "");
  log.addEventListener("blur", () => log.removeAttribute(HOLD), { once: true });
  moveFocus(log, { leaving: card }, { preventScroll: true });
}

export function handOffFocus(cardId: string, card: HTMLElement): void {
  const line = lineOf(cardId);
  if (line !== null) {
    owed = null;
    moveFocus(line, { leaving: card });
    return;
  }
  owed = cardId;
  hold(card);
}

export function takeOwedFocus(cardId: string, line: HTMLElement | null): void {
  if (owed !== cardId || line === null) return;
  owed = null;
  moveFocus(line, { landing: true });
}
