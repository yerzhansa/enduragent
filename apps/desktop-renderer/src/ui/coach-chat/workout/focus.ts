import { holdFocus, moveFocus } from "../../focus-landing";

let owed: string | null = null;

const lineOf = (cardId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-workout-line="${CSS.escape(cardId)}"]`);

export function handOffFocus(cardId: string, card: HTMLElement): void {
  const line = lineOf(cardId);
  if (line !== null) {
    owed = null;
    moveFocus(line, { leaving: card });
    return;
  }
  owed = cardId;
  holdFocus(card);
}

export function takeOwedFocus(cardId: string, line: HTMLElement | null): void {
  if (owed !== cardId || line === null) return;
  owed = null;
  moveFocus(line, { landing: true });
}
