import { useEffect, type RefObject } from "react";
import { useEnduragentStore } from "../../../state/store";
import { moveFocus, onFocusLandingReset } from "../../focus-landing";

const TEXT_BOX_ID = "message";

let pendingAtOpen: ReadonlySet<string> | null = null;
let arrivalFrom: Element | null = null;
const focused = new Set<string>();

useEnduragentStore.subscribe((store) => {
  const state = store.coachChat.state;
  if (state === null) {
    pendingAtOpen = null;
    arrivalFrom = null;
    focused.clear();
  } else if (pendingAtOpen === null && state.plan !== null) {
    pendingAtOpen = new Set(state.plan.pending.map(({ changeId }) => changeId));
  }
});

onFocusLandingReset(() => {
  arrivalFrom = null;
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
    const target = heading.current;
    const from = arrivalFrom;
    arrivalFrom = null;
    if (typing() || target === null) return;
    moveFocus(target, { landing: true, pressedIn: from });
  }, [changeId, heading]);
}

export function markArrivalFrom(control: Element): void {
  arrivalFrom = control;
}

export function focusTextBox(card: HTMLElement | null): void {
  moveFocus(document.getElementById(TEXT_BOX_ID), { pressedIn: card, landing: true });
}
