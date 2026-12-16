import {
  FreeCoachWindowEventSchema,
  type ChatActParams,
  type FreeCoachView,
} from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import {
  FREE_COACH_FOCUS_ACTION,
  type FreeCoachBridge,
  type FreeCoachDeleteAnswer,
  type FreeCoachSignInAnswer,
  type FreeCoachSignOutAnswer,
  type FreeCoachWindowAction,
} from "../src/free-coach/bridge";
import { createFreeCoachController } from "../src/free-coach/controller";
import { FREE_COACH_SIGNED_OUT, freeCoachView, googleEntry } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START, type FreeCoachFlows } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { chatState, OPEN_CHAT, startChat } from "./coach-chat-harness";

const CONNECTED: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "connected",
  selected: true,
  credits: 42,
  keyStored: true,
  usedBefore: true,
  catalog: { model: "example/model-a", starterCredits: 50, freeGrants: "open" },
};

const SIGNING_IN_VIEW: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "signing-in",
  signIn: { phase: "waiting-for-browser" },
};

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fakeBridge() {
  const signIn = deferred<FreeCoachSignInAnswer>();
  const signOut = deferred<FreeCoachSignOutAnswer>();
  const erase = deferred<FreeCoachDeleteAnswer>();
  const bridge = {
    freeCoachOffered: vi.fn(async () => true),
    freeCoachSignIn: vi.fn(() => signIn.promise),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachReopen: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(() => signOut.promise),
    freeCoachDelete: vi.fn(() => erase.promise),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
  return { bridge, signIn, signOut, erase };
}

function harness(feed: FreeCoachView | null = CONNECTED) {
  const fake = fakeBridge();
  let flows: FreeCoachFlows = FREE_COACH_FLOWS_START;
  const openAiChoice = vi.fn<() => void>();
  const recordBuyCredits = vi.fn();
  const controller = createFreeCoachController({
    bridge: fake.bridge,
    read: () =>
      freeCoachView({
        coachChat: { ...OPEN_CHAT, state: chatState(feed === null ? {} : { freeCoach: feed }) },
        freeCoachFlows: flows,
      }),
    publish: (next) => {
      flows = next;
    },
    openAiChoice,
    recordBuyCredits,
  });
  return { ...fake, controller, flows: () => flows, openAiChoice, recordBuyCredits };
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

describe("the Free Coach window view", () => {
  it("joins ChatState.freeCoach with the flow answers", () => {
    const flows: FreeCoachFlows = {
      ...FREE_COACH_FLOWS_START,
      offered: true,
      running: "sign-out",
      signOut: { status: "refused", reason: "busy" },
    };
    const view = freeCoachView({
      coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: CONNECTED }) },
      freeCoachFlows: flows,
    });
    expect(view).toEqual({ ...CONNECTED, known: true, offered: true, flows });
  });

  it("reads as signed out until the feed has a Free Coach view", () => {
    const view = freeCoachView({ coachChat: EMPTY_CHAT, freeCoachFlows: FREE_COACH_FLOWS_START });
    expect(view).toEqual({
      ...FREE_COACH_SIGNED_OUT,
      known: false,
      offered: false,
      flows: FREE_COACH_FLOWS_START,
    });
  });

  it("gives the same object for the same inputs, so a store selector stays stable", () => {
    const state = {
      coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: CONNECTED }) },
      freeCoachFlows: FREE_COACH_FLOWS_START,
    };
    expect(freeCoachView(state)).toBe(freeCoachView({ ...state }));
  });

  it.each([
    ["no sign-in and no delete", null, null, "start"],
    ["a sign-in waits", { phase: "waiting-for-browser" }, null, "reopen"],
    ["a sign-in completes", { phase: "completing-sign-in" }, null, "reopen"],
    ["a delete's Google step runs", null, { phase: "google-for-erase" }, "disabled"],
    ["a delete runs with the key", null, { phase: "erase-with-key" }, "disabled"],
    [
      "both, which never happens",
      { phase: "waiting-for-browser" },
      { phase: "google-for-erase" },
      "disabled",
    ],
  ] as const)("gives every Google entry one state when %s", (_, signIn, erase, entry) => {
    expect(googleEntry({ ...CONNECTED, signIn, erase })).toBe(entry);
  });
});

describe("the Free Coach controller", () => {
  it("reads whether Free Coach is offered when it starts", async () => {
    const test = harness();
    await test.controller.start();
    expect(test.bridge.freeCoachOffered).toHaveBeenCalledOnce();
    expect(test.flows().offered).toBe(true);
  });

  it("treats an offered check that fails as not offered", async () => {
    const test = harness();
    test.bridge.freeCoachOffered.mockRejectedValueOnce(new TypeError("synthetic"));
    await test.controller.start();
    expect(test.flows().offered).toBe(false);
  });

  it("starts a sign-in through the bridge and keeps its answer", async () => {
    const test = harness(FREE_COACH_SIGNED_OUT);
    test.controller.actions.signIn();
    expect(test.bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    expect(test.flows()).toMatchObject({ running: "sign-in", signIn: null });
    test.signIn.resolve({ status: "paused" });
    await settle();
    expect(test.flows()).toMatchObject({ running: null, signIn: { status: "paused" } });
  });

  it("reopens the waiting sign-in on a second click and never starts another (EC-02)", async () => {
    const test = harness({
      ...FREE_COACH_SIGNED_OUT,
      state: "signing-in",
      signIn: { phase: "waiting-for-browser" },
    });
    test.controller.actions.signIn();
    test.controller.actions.signIn();
    expect(test.bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    expect(test.flows().running).toBeNull();
    test.signIn.resolve({ status: "reopened" });
    await settle();
    expect(test.flows().signIn).toBeNull();
  });

  it("reopens the sign-in page only while a sign-in waits", () => {
    const waiting = harness(SIGNING_IN_VIEW);
    waiting.controller.actions.reopen();
    expect(waiting.bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    expect(waiting.flows().running).toBeNull();
    const idle = harness(FREE_COACH_SIGNED_OUT);
    idle.controller.actions.reopen();
    const deleting = harness({
      ...CONNECTED,
      state: "deleting",
      erase: { phase: "google-for-erase" },
    });
    deleting.controller.actions.reopen();
    expect(idle.bridge.freeCoachSignIn).not.toHaveBeenCalled();
    expect(deleting.bridge.freeCoachSignIn).not.toHaveBeenCalled();
  });

  it("reopens a delete's own Google page through the reopen channel, never a sign-in (CL-016)", () => {
    const waiting = harness({
      ...CONNECTED,
      state: "deleting",
      erase: { phase: "google-for-erase" },
    });
    waiting.controller.actions.reopen();
    expect(waiting.bridge.freeCoachReopen).toHaveBeenCalledOnce();
    expect(waiting.bridge.freeCoachSignIn).not.toHaveBeenCalled();
    const withKey = harness({
      ...CONNECTED,
      state: "deleting",
      erase: { phase: "erase-with-key" },
    });
    withKey.controller.actions.reopen();
    expect(withKey.bridge.freeCoachReopen).not.toHaveBeenCalled();
    const signingIn = harness(SIGNING_IN_VIEW);
    signingIn.controller.actions.reopen();
    expect(signingIn.bridge.freeCoachReopen).not.toHaveBeenCalled();
  });

  it("sends nothing from a Google entry while a delete runs (CL-016)", () => {
    const test = harness({ ...CONNECTED, state: "deleting", erase: { phase: "google-for-erase" } });
    test.controller.actions.signIn();
    expect(test.bridge.freeCoachSignIn).not.toHaveBeenCalled();
  });

  it("cancels, signs out and deletes through the bridge", async () => {
    const test = harness();
    test.controller.actions.cancel();
    expect(test.bridge.freeCoachCancel).toHaveBeenCalledOnce();

    test.controller.actions.signOut();
    expect(test.flows().running).toBe("sign-out");
    test.controller.actions.deleteAccount();
    expect(test.bridge.freeCoachDelete).not.toHaveBeenCalled();
    test.signOut.resolve({ status: "signed-out" });
    await settle();
    expect(test.flows()).toMatchObject({ running: null, signOut: { status: "signed-out" } });

    test.controller.actions.deleteAccount();
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledOnce();
    expect(test.flows().running).toBe("delete");
    test.erase.resolve({ status: "failed" });
    await settle();
    expect(test.flows()).toMatchObject({ running: null, delete: { status: "failed" } });
  });

  it("ends a flow as not finished when the bridge fails", async () => {
    const test = harness(FREE_COACH_SIGNED_OUT);
    test.bridge.freeCoachSignIn.mockRejectedValueOnce(new TypeError("synthetic"));
    test.controller.actions.signIn();
    await settle();
    expect(test.flows()).toMatchObject({ running: null, signIn: { status: "not-finished" } });
  });

  it("asks main for the catalog when an AI choice shows", async () => {
    const test = harness(FREE_COACH_SIGNED_OUT);
    test.controller.actions.readCatalog();
    await settle();
    expect(test.bridge.freeCoachReadCatalog).toHaveBeenCalledOnce();
  });

  it("shows the Buy credits message where it was pressed and closes it on Dismiss", () => {
    const test = harness();
    test.controller.actions.buyCredits("low_credits_notice");
    expect(test.recordBuyCredits).toHaveBeenCalledExactlyOnceWith("low_credits_notice");
    expect(test.flows().buyCredits).toBe("low_credits_notice");
    test.controller.actions.dismissBuyCredits();
    expect(test.flows().buyCredits).toBeNull();
  });

  it("asks for the AI choice on Or use your own AI and closes the message (FR-053)", () => {
    const test = harness();
    test.controller.actions.buyCredits("exhausted_card");
    test.controller.actions.chooseAnotherAi();
    expect(test.openAiChoice).toHaveBeenCalledOnce();
    expect(test.flows().buyCredits).toBeNull();
  });

  it("stops publishing after dispose", async () => {
    const test = harness(FREE_COACH_SIGNED_OUT);
    test.controller.actions.signIn();
    test.controller.dispose();
    test.signIn.resolve({ status: "granted", remainingCredits: 50, creditsPerUsd: 100 } as never);
    await settle();
    expect(test.flows().running).toBe("sign-in");
  });
});

describe("Choose another AI in the store", () => {
  const auth = () => fakeBridge().bridge;
  const { requestCoachAiChooser } = useEnduragentStore.getState();

  afterEach(() => {
    useEnduragentStore.setState({
      activeView: "chat",
      coachChat: EMPTY_CHAT,
      requestCoachAiChooser,
    });
  });

  it("asks Chat's AI choice to open on Or use your own AI", () => {
    const chooser = vi.fn();
    useEnduragentStore.setState({ activeView: "chat", requestCoachAiChooser: chooser });
    const stop = startFreeCoach(useEnduragentStore, auth(), { record: vi.fn() });
    useEnduragentStore.getState().freeCoachActions?.chooseAnotherAi();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
    expect(chooser).toHaveBeenCalledOnce();
    useEnduragentStore.getState().consumeFreeCoachOwnAiRequest();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(false);
    stop();
    expect(useEnduragentStore.getState().freeCoachActions).toBeNull();
  });

  it("asks the Settings Change menu instead of leaving Settings", () => {
    const chooser = vi.fn();
    useEnduragentStore.setState({ activeView: "settings", requestCoachAiChooser: chooser });
    const stop = startFreeCoach(useEnduragentStore, auth(), { record: vi.fn() });
    useEnduragentStore.getState().freeCoachActions?.chooseAnotherAi();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
    expect(chooser).not.toHaveBeenCalled();
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    useEnduragentStore.getState().consumeFreeCoachOwnAiRequest();
    stop();
  });

  it("reads not offered from a bridge that lacks the Free Coach methods", async () => {
    const stop = startFreeCoach(useEnduragentStore, {}, { record: vi.fn() });
    await settle();
    expect(useEnduragentStore.getState().freeCoachFlows.offered).toBe(false);
    stop();
  });
});

describe("the focus action", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the free-coach focus only while Free Coach is the AI (FR-040)", async () => {
    const { chat, coach, show } = startChat();
    chat.focused();
    await show(chatState({ freeCoach: { ...CONNECTED, selected: false } }));
    chat.focused();
    await vi.advanceTimersByTimeAsync(0);
    expect(coach.actions).toEqual([]);

    await show(chatState({ freeCoach: CONNECTED }));
    chat.focused();
    await vi.advanceTimersByTimeAsync(0);
    expect(coach.actions).toEqual([{ kind: "free-coach", event: { kind: "focus" } }]);
  });

  it("keeps the recheck while the AI refuses, next to the focus", async () => {
    const { chat, coach, show } = startChat();
    const sending = {
      kind: "ai-refused",
      failure: "billing",
      provider: "enduragent-free",
    } as const;
    await show(chatState({ freeCoach: CONNECTED, sending }));
    coach.actions.length = 0;
    chat.focused();
    await vi.advanceTimersByTimeAsync(0);
    expect(coach.actions).toEqual([
      { kind: "recheck-ai" },
      { kind: "free-coach", event: { kind: "focus" } },
    ]);
  });

  it("can express only the focus event (P2-9)", () => {
    const action: FreeCoachWindowAction = FREE_COACH_FOCUS_ACTION;
    const asChatAction: ChatActParams["action"] = action;
    expect(asChatAction).toEqual({ kind: "free-coach", event: { kind: "focus" } });
    const mainOnly = { kind: "sign-in-started" } as const;
    // @ts-expect-error the window's action type has no main-only events
    const refused: FreeCoachWindowAction["event"] = mainOnly;
    expect(refused.kind).toBe("sign-in-started");
    expect(FreeCoachWindowEventSchema.safeParse({ kind: "sign-in-started" }).success).toBe(false);
    expect(FreeCoachWindowEventSchema.safeParse({ kind: "focus" }).success).toBe(true);
  });
});
