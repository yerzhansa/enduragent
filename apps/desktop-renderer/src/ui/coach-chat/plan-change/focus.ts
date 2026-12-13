import { useEffect, type RefObject } from "react";
import { useEnduragentStore } from "../../../state/store";

const TEXT_BOX_ID = "message";

let pendingAtOpen: ReadonlySet<string> | null = null;
const focused = new Set<string>();

useEnduragentStore.subscribe((store, before) => {
  const state = store.coachChat.state;
  if (state === null) {
    pendingAtOpen = null;
    focused.clear();
  } else if (before.coachChat.state === null) {
    pendingAtOpen = new Set(state.plan?.pending.map(({ changeId }) => changeId));
  }
});

function typing(): boolean {
  const active = document.activeElement;
  return (
    (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) &&
    active.value !== ""
  );
}

// FR-020: a card that arrives while the Chat is open takes focus once; cards there at open do not.
export function useArrivalFocus(changeId: string, heading: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (pendingAtOpen === null || pendingAtOpen.has(changeId) || focused.has(changeId)) return;
    focused.add(changeId);
    if (!typing()) heading.current?.focus();
  }, [changeId, heading]);
}

export function focusTextBox(): void {
  document.getElementById(TEXT_BOX_ID)?.focus();
}
