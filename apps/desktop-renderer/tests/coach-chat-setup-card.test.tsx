import type { ChatState } from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingActions } from "../src/onboarding/controller";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { SetupCard } from "../src/ui/coach-chat/SetupCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { TEST_LLM_CONFIGURATION } from "./onboarding-harness";
import { freeRouteView } from "./openrouter-test-bridge";

const NO_AI_YET = {
  ...READY_ONBOARDING,
  readiness: { provider: false, trainingData: false },
  configuration: { ...TEST_LLM_CONFIGURATION, active: null },
};

const WAITING: Partial<ChatState> = {
  waiting: [
    {
      kind: "message",
      submissionId: "m1",
      text: "How should I train this week?",
      attachments: [],
      answersQuestionId: null,
    },
  ],
};

describe("the setup cards of the new Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const show = async (onboarding: object, values: Partial<ChatState>) => {
    useEnduragentStore.setState({ onboarding: onboarding as never });
    await act(() => chat.show(chatState(values)));
    return renderLocalized(<SetupCard />);
  };

  it("first launch with no AI shows the setup card in the card style", async () => {
    await show(NO_AI_YET, {});
    const card = screen.getByRole("region", { name: "Connect an AI to get coach replies" });
    expect(card.getAttribute("data-coach-card")).toBe("setup");
    expect(card.textContent).toContain("Set up your coach");
    expect(within(card).getByRole("heading").id).toBe("setup-panel-title-coach");
    expect(screen.queryByRole("region", { name: "Choose an AI to get a reply" })).toBeNull();
  });

  it("a message that waits for an AI gets the card that offers one, main choice first", async () => {
    const openRouter = vi.fn();
    useEnduragentStore.setState({
      onboardingActions: {
        selectProvider: vi.fn(),
        openRouter: { start: openRouter, dismiss: vi.fn() },
      } as unknown as OnboardingActions,
    });
    await show(NO_AI_YET, { ...WAITING, sending: { kind: "no-ai" } });
    expect(screen.getByRole("region", { name: "Connect an AI to get coach replies" })).toBeTruthy();
    const card = screen.getByRole("region", { name: "Choose an AI to get a reply" });
    expect(card.textContent).toContain("Choose an AI to get my reply.");
    const buttons = within(card).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Sign in free with OpenRouter",
      "Sign in with ChatGPT",
      "More options",
    ]);
    await userEvent.click(buttons[0]!);
    expect(openRouter).toHaveBeenCalledOnce();
  });

  it("OpenRouter with no credits offers the free model first", async () => {
    const useFreeModel = vi.fn();
    useEnduragentStore.setState({
      onboardingActions: {
        openRouter: { useFreeModel, addCredits: vi.fn() },
      } as unknown as OnboardingActions,
    });
    await show(
      {
        ...READY_ONBOARDING,
        configuration: {
          ...TEST_LLM_CONFIGURATION,
          active: { provider: "openrouter", model: "x", kind: "listed" },
        },
        openRouter: { ...READY_ONBOARDING.openRouter, freeRoute: freeRouteView("never-paid") },
      },
      { ...WAITING, sending: { kind: "ai-refused", failure: "billing", provider: "openrouter" } },
    );
    const card = screen.getByRole("region", { name: "Your OpenRouter account has no credits yet" });
    const use = within(card).getByRole("button", { name: "Use the free model" });
    const credits = within(card).getByRole("button", { name: "Add credits" });
    expect(use.compareDocumentPosition(credits) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(use.dataset["emphasis"]).toBe("primary");
    await userEvent.click(use);
    expect(useFreeModel).toHaveBeenCalledOnce();
  });

  it("with an AI that works, no setup card shows", async () => {
    const { container } = await show(READY_ONBOARDING, WAITING);
    expect(container.textContent).toBe("");
  });
});
