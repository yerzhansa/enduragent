import type { FreeCoachView } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { chatState } from "./coach-chat-harness";

const NOT_CONNECTED = { ai: null, training: null } as const;
const SIGNING_IN: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "signing-in",
  selected: true,
  signIn: { phase: "completing-sign-in" },
};
const KEYED: FreeCoachView = { ...SIGNING_IN, state: "connected", credits: 50, keyStored: true };
const NO_AI = {
  ...READY_ONBOARDING,
  hasSuccessfulLoad: true,
  readiness: { ...READY_ONBOARDING.readiness, provider: false },
};

const showFeed = (freeCoach: FreeCoachView): void =>
  useEnduragentStore.getState().showCoachChat({ state: chatState({ freeCoach }) });

afterEach(() => {
  vi.useRealTimers();
  useEnduragentStore.setState({
    coachChat: EMPTY_CHAT,
    onboarding: READY_ONBOARDING,
    coachSetupConnectedAt: NOT_CONNECTED,
  });
});

describe("when the Free Coach AI counts as connected for the Chat receipt", () => {
  it("is the moment the feed first shows its key, and a later Settings read keeps it", () => {
    vi.useFakeTimers({ now: Date.parse("1998-03-02T08:00:00Z") });
    useEnduragentStore.setState({ onboarding: NO_AI, coachSetupConnectedAt: NOT_CONNECTED });
    showFeed(SIGNING_IN);
    expect(useEnduragentStore.getState().coachSetupConnectedAt.ai).toBeNull();
    showFeed(KEYED);
    const at = Date.parse("1998-03-02T08:00:00Z");
    expect(useEnduragentStore.getState().coachSetupConnectedAt.ai).toBe(at);
    vi.setSystemTime(at + 5_000);
    useEnduragentStore.getState().setOnboarding({ ...NO_AI });
    expect(useEnduragentStore.getState().coachSetupConnectedAt.ai).toBe(at);
    useEnduragentStore.getState().setOnboarding(READY_ONBOARDING);
    expect(useEnduragentStore.getState().coachSetupConnectedAt.ai).toBe(at);
  });

  it("is not stamped when Free Coach replaces an AI that was already connected", () => {
    useEnduragentStore.setState({
      onboarding: READY_ONBOARDING,
      coachSetupConnectedAt: NOT_CONNECTED,
    });
    showFeed({ ...KEYED, selected: false, keyStored: false, state: "signed-out", signIn: null });
    showFeed(KEYED);
    expect(useEnduragentStore.getState().coachSetupConnectedAt.ai).toBeNull();
  });

  it("is not stamped for a key that was already stored when Chat opened", () => {
    useEnduragentStore.setState({ onboarding: NO_AI, coachSetupConnectedAt: NOT_CONNECTED });
    showFeed(KEYED);
    expect(useEnduragentStore.getState().coachSetupConnectedAt.ai).toBeNull();
  });
});
