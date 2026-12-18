import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import type {
  FreeCoachBridge,
  FreeCoachDeleteAnswer,
  FreeCoachSignInAnswer,
  FreeCoachSignOutAnswer,
} from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import type { OnboardingController } from "../src/onboarding/controller";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { chatState, OPEN_CHAT } from "./coach-chat-harness";

let stop: () => void = () => undefined;

afterEach(() => {
  stop();
  stop = () => undefined;
  useEnduragentStore.setState({
    coachChat: EMPTY_CHAT,
    freeCoachFlows: FREE_COACH_FLOWS_START,
    onboardingActions: null,
  });
});

const settle = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
};

async function start(answers: {
  readonly signIn?: FreeCoachSignInAnswer;
  readonly signOut?: FreeCoachSignOutAnswer;
  readonly erase?: FreeCoachDeleteAnswer;
}) {
  const refresh = vi.fn<OnboardingController["refresh"]>(async () => undefined);
  useEnduragentStore.setState({
    coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: FREE_COACH_SIGNED_OUT }) },
    onboardingActions: { refresh } as unknown as OnboardingController,
  });
  const bridge = {
    freeCoachOffered: vi.fn(async () => true),
    freeCoachSignIn: vi.fn(
      async (): Promise<FreeCoachSignInAnswer> => answers.signIn ?? { status: "canceled" },
    ),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachReopen: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(
      async (): Promise<FreeCoachSignOutAnswer> => answers.signOut ?? { status: "signed-out" },
    ),
    freeCoachDelete: vi.fn(
      async (): Promise<FreeCoachDeleteAnswer> => answers.erase ?? { status: "canceled" },
    ),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
  stop = startFreeCoach(useEnduragentStore, bridge, { record: vi.fn() });
  await settle();
  const actions = useEnduragentStore.getState().freeCoachActions;
  if (actions === null) throw new Error("Free Coach actions not bound");
  return { actions, refresh };
}

describe("the AI choice after a Free Coach flow", () => {
  it.each(["granted", "rotated", "noCredits"] as const)(
    "reloads the setup state when a sign-in ends %s",
    async (status) => {
      const { actions, refresh } = await start({ signIn: { status } });
      actions.signIn();
      await settle();
      expect(refresh).toHaveBeenCalledOnce();
      expect(refresh).toHaveBeenCalledWith(false);
    },
  );

  it.each(["noCreditsKept", "paused", "canceled", "not-finished", "failed"] as const)(
    "leaves the setup state alone when a sign-in ends %s",
    async (status) => {
      const { actions, refresh } = await start({ signIn: { status } });
      actions.signIn();
      await settle();
      expect(refresh).not.toHaveBeenCalled();
    },
  );

  it("reloads the setup state after sign-out", async () => {
    const { actions, refresh } = await start({ signOut: { status: "signed-out" } });
    actions.signOut();
    await settle();
    expect(refresh).toHaveBeenCalledWith(false);
  });

  it("reloads the setup state after the account is erased, and not after a failed delete", async () => {
    const erased = await start({ erase: { status: "erased" } });
    erased.actions.deleteAccount();
    await settle();
    expect(erased.refresh).toHaveBeenCalledWith(false);
    stop();

    const failed = await start({ erase: { status: "failed" } });
    failed.actions.deleteAccount();
    await settle();
    expect(failed.refresh).not.toHaveBeenCalled();
  });
});
