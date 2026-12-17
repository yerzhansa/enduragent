import type { FreeCoachSignInAnswer } from "../../free-coach/bridge";
import { useEffect, useRef, useState } from "react";
import { useEnduragentStore } from "../../state/store";

export interface OwnAiPicker {
  readonly open: boolean;
  readonly request: number;
  close(): void;
}

const LANDED: ReadonlySet<FreeCoachSignInAnswer["status"]> = new Set([
  "granted",
  "rotated",
  "noCredits",
]);

export function useOwnAiPicker(): OwnAiPicker {
  const requested = useEnduragentStore(
    (state) => state.freeCoachOwnAiRequested && state.activeView === "chat",
  );
  const consume = useEnduragentStore((state) => state.consumeFreeCoachOwnAiRequest);
  const provider = useEnduragentStore(
    (state) => state.onboarding.configuration?.active?.provider ?? null,
  );
  const answer = useEnduragentStore((state) => state.freeCoachFlows.signIn);
  const selected = useEnduragentStore(
    (state) => state.coachChat.state?.freeCoach?.selected === true,
  );
  const [request, setRequest] = useState(0);
  const [open, setOpen] = useState(false);
  const openedWith = useRef({ provider, answer, selected });
  const switched = open && openedWith.current.selected && !selected;

  useEffect(() => {
    if (!requested) return;
    consume();
    openedWith.current = { provider, answer, selected };
    setOpen(true);
    setRequest((count) => count + 1);
  }, [requested]);

  useEffect(() => {
    if (!open) return;
    const at = openedWith.current;
    const landed = answer !== at.answer && answer !== null && LANDED.has(answer.status);
    if (provider !== at.provider || landed || switched) setOpen(false);
  }, [answer, open, provider, switched]);

  const shown = open && !switched;
  return { open: shown, request: shown ? request : 0, close: () => setOpen(false) };
}
