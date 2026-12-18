import { act } from "@testing-library/react";
import type { FreeCoachView } from "@enduragent/coach-contract";
import { vi } from "vitest";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import type {
  FreeCoachBridge,
  FreeCoachDeleteAnswer,
  FreeCoachSignInAnswer,
  FreeCoachSignOutAnswer,
} from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { resetDeleteDialog } from "../src/ui/free-coach/delete-dialog-state";
import type { UsageEventsView } from "../src/usage-events/types";
import { chatState, OPEN_CHAT } from "./coach-chat-harness";

export const CONNECTED: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "connected",
  selected: true,
  credits: 42,
  keyStored: true,
  usedBefore: true,
  catalog: { model: "example/model-a", starterCredits: 50, freeGrants: "open" },
};

export const USED_BEFORE_OTHER_LANE: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  usedBefore: true,
};

export const USAGE_ON: UsageEventsView = {
  canSend: true,
  sharing: true,
  lock: null,
  checkInOffBy: null,
};

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export function fakeBridge(offered = true) {
  const signIn = deferred<FreeCoachSignInAnswer>();
  const signOut = deferred<FreeCoachSignOutAnswer>();
  let erase = deferred<FreeCoachDeleteAnswer>();
  const bridge = {
    freeCoachOffered: vi.fn(async () => offered),
    freeCoachSignIn: vi.fn(() => signIn.promise),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachReopen: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(() => signOut.promise),
    freeCoachDelete: vi.fn(() => erase.promise),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
  return {
    bridge,
    signIn,
    signOut,
    erase: () => erase,
    nextErase() {
      erase = deferred<FreeCoachDeleteAnswer>();
    },
  };
}

let stop: () => void = () => undefined;

export async function startWith(
  feed: FreeCoachView | null,
  options: { readonly offered?: boolean; readonly usage?: UsageEventsView } = {},
) {
  const fake = fakeBridge(options.offered ?? true);
  const record = vi.fn();
  useEnduragentStore.setState({
    activeView: "settings",
    usage: { ...USAGE_SURFACE_START, view: options.usage ?? USAGE_ON },
    coachChat: { ...OPEN_CHAT, state: chatState(feed === null ? {} : { freeCoach: feed }) },
  });
  stop = startFreeCoach(useEnduragentStore, fake.bridge, { record });
  await act(async () => {
    await Promise.resolve();
  });
  return { ...fake, record };
}

export function setFeed(feed: FreeCoachView): void {
  act(() => {
    useEnduragentStore.setState({
      coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: feed }) },
    });
  });
}

export async function answer<T>(pending: Deferred<T>, value: T): Promise<void> {
  await act(async () => {
    pending.resolve(value);
    for (let index = 0; index < 5; index += 1) await Promise.resolve();
  });
}

export function stopFreeCoach(): void {
  stop();
  stop = () => undefined;
  resetDeleteDialog();
  useEnduragentStore.setState({
    coachChat: EMPTY_CHAT,
    freeCoachFlows: FREE_COACH_FLOWS_START,
    freeCoachOwnAiRequested: false,
    usage: USAGE_SURFACE_START,
  });
}
