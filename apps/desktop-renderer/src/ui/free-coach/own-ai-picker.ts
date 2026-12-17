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
  const [request, setRequest] = useState(0);
  const [open, setOpen] = useState(false);
  const openedWith = useRef({ provider, answer });

  useEffect(() => {
    if (!requested) return;
    consume();
    openedWith.current = { provider, answer };
    setOpen(true);
    setRequest((count) => count + 1);
  }, [requested]);

  useEffect(() => {
    if (!open) return;
    const at = openedWith.current;
    const landed = answer !== at.answer && answer !== null && LANDED.has(answer.status);
    if (provider !== at.provider || landed) setOpen(false);
  }, [answer, open, provider]);

  return { open, request: open ? request : 0, close: () => setOpen(false) };
}
