import { act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import {
  mountWizard,
  resetOnboardingStore,
  testBridge,
  TEST_LLM_CONFIGURATION,
} from "./onboarding-harness";

let stop: () => void = () => undefined;
let chat: ReturnType<typeof startChatOnScreen>;

afterEach(() => {
  stop();
  chat.close();
  resetOnboardingStore();
  useEnduragentStore.setState({ freeCoachFlows: FREE_COACH_FLOWS_START });
});

describe("the Coach Setup card after a Free Coach sign-in", () => {
  it("drops the AI choice once the sign-in connects, with no reload", async () => {
    const user = userEvent.setup();
    chat = startChatOnScreen();
    await act(() => chat.show(chatState({ freeCoach: FREE_COACH_SIGNED_OUT })));
    const onboarding = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    onboarding.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    onboarding.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
    onboarding.llmConfiguration.mockResolvedValue({ ...TEST_LLM_CONFIGURATION, active: null });
    const freeCoach = {
      freeCoachOffered: vi.fn(async () => true),
      freeCoachSignIn: vi.fn(async () => {
        onboarding.llmConfiguration.mockResolvedValue({
          ...TEST_LLM_CONFIGURATION,
          active: { provider: "enduragent-free", model: "example/model-a", kind: "listed" },
        });
        onboarding.credentialStatuses.mockResolvedValue([
          { slot: "enduragent-free", state: "configured", runtimeState: "active" },
        ] as never);
        return { status: "granted" } as const;
      }),
      freeCoachCancel: vi.fn(async () => true),
      freeCoachReopen: vi.fn(async () => true),
      freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
      freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
      freeCoachReadCatalog: vi.fn(async () => true),
    } satisfies FreeCoachBridge;
    await act(async () => {
      stop = startFreeCoach(useEnduragentStore, freeCoach, { record: vi.fn() });
    });
    const wizard = mountWizard({ bridge: onboarding, placement: "coach" });
    await wizard.open();
    expect(document.querySelector('[data-coach-card="setup"]')).not.toBeNull();

    await user.click(
      document.querySelector<HTMLElement>('[data-setup-trigger="ai"]') as HTMLElement,
    );
    await user.click(
      document.querySelector<HTMLElement>('[data-lane="enduragent-free"]') as HTMLElement,
    );

    await waitFor(() => expect(document.querySelector('[data-coach-card="setup"]')).toBeNull());
    wizard.controller.dispose();
  });
});
