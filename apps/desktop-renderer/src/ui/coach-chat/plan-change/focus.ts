import { useEffect, useLayoutEffect, type RefObject } from "react";
import { useEnduragentStore } from "../../../state/store";
import { holdFocus, moveFocus } from "../../focus-landing";

const TEXT_BOX_ID = "message";

let pendingAtOpen: ReadonlySet<string> | null = null;
const focused = new Set<string>();

useEnduragentStore.subscribe((store) => {
  const state = store.coachChat.state;
  if (state === null) {
    pendingAtOpen = null;
    focused.clear();
  } else if (pendingAtOpen === null && state.plan !== null) {
    pendingAtOpen = new Set(state.plan.pending.map(({ changeId }) => changeId));
  }
});

function typing(): boolean {
  const active = document.activeElement;
  return (
    (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) &&
    active.value !== ""
  );
}

export function useArrivalFocus(changeId: string, heading: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (pendingAtOpen === null || pendingAtOpen.has(changeId) || focused.has(changeId)) return;
    focused.add(changeId);
    if (!typing()) heading.current?.focus();
  }, [changeId, heading]);
}

export function useHoldOnClose(card: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const node = card.current;
    return () => {
      if (node?.contains(document.activeElement) === true) holdFocus(node);
    };
  }, [card]);
}

export function focusTextBox(card: HTMLElement | null): void {
  moveFocus(document.getElementById(TEXT_BOX_ID), { pressedIn: card, landing: true });
}
