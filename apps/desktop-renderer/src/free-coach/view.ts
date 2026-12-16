import type { FreeCoachView } from "@enduragent/coach-contract";
import type { ChatSurface } from "../coach-chat/state";
import type { FreeCoachFlows } from "../state/free-coach-slice";
import { FREE_COACH_STARTER_CREDITS_FALLBACK } from "../ui/free-coach/copy";

export const FREE_COACH_SIGNED_OUT: FreeCoachView = Object.freeze({
  state: "signed-out",
  selected: false,
  credits: null,
  stale: false,
  keyStored: false,
  usedBefore: false,
  catalog: null,
  signIn: null,
  erase: null,
  modelUpdate: null,
  lastFailure: null,
});

export interface FreeCoachWindowView extends FreeCoachView {
  readonly known: boolean;
  readonly offered: boolean;
  readonly flows: FreeCoachFlows;
}

export interface FreeCoachViewInput {
  readonly coachChat: Pick<ChatSurface, "state">;
  readonly freeCoachFlows: FreeCoachFlows;
}

let last: {
  readonly feed: FreeCoachView | undefined;
  readonly flows: FreeCoachFlows;
  readonly view: FreeCoachWindowView;
} | null = null;

export function freeCoachView(state: FreeCoachViewInput): FreeCoachWindowView {
  const feed = state.coachChat.state?.freeCoach;
  const flows = state.freeCoachFlows;
  if (last !== null && last.feed === feed && last.flows === flows) return last.view;
  const view: FreeCoachWindowView = {
    ...(feed ?? FREE_COACH_SIGNED_OUT),
    known: feed !== undefined,
    offered: flows.offered,
    flows,
  };
  last = { feed, flows, view };
  return view;
}

export type GoogleEntry = "start" | "reopen" | "disabled";

export function googleEntry(view: Pick<FreeCoachView, "signIn" | "erase">): GoogleEntry {
  if (view.erase !== null) return "disabled";
  if (view.signIn !== null) return "reopen";
  return "start";
}

export function freeCoachStarterCredits(view: Pick<FreeCoachView, "catalog">): number {
  return view.catalog?.starterCredits ?? FREE_COACH_STARTER_CREDITS_FALLBACK;
}
