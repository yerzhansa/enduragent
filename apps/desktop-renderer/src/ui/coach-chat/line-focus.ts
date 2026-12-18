import { useLayoutEffect, type RefObject } from "react";
import { holdFocus, mayTakeFocus, moveFocus } from "../focus-landing";

let owed: string | null = null;

const lineOf = (key: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-focus-line="${CSS.escape(key)}"]`);

export function lineFocusProps(key: string) {
  return { tabIndex: -1, className: "focus:outline-none", "data-focus-line": key };
}

export function handOffFocus(key: string, card: HTMLElement, log?: HTMLElement | null): void {
  const line = lineOf(key);
  if (line !== null) {
    owed = null;
    moveFocus(line, { leaving: card });
    return;
  }
  owed = key;
  holdFocus(card, log);
}

export function takeOwedFocus(key: string, line: HTMLElement | null): void {
  if (owed !== key || line === null) return;
  owed = null;
  moveFocus(line, { landing: true });
}

export function resetOwedFocus(): void {
  owed = null;
}

export function useHandOffOnClose(key: string, card: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const node = card.current;
    return () => {
      if (node !== null && mayTakeFocus({ leaving: node })) handOffFocus(key, node);
    };
  }, [key, card]);
}

export function useOwedFocus(key: string): void {
  useLayoutEffect(() => takeOwedFocus(key, lineOf(key)), [key]);
}

export function useHoldOnClose(card: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const node = card.current;
    return () => {
      if (node?.contains(document.activeElement) === true) holdFocus(node);
    };
  }, [card]);
}
