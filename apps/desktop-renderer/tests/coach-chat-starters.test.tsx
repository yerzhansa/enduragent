import type { ChatState } from "@enduragent/coach-contract";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { chatState, startChatOnScreen, turnItem } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { TEST_LLM_CONFIGURATION } from "./onboarding-harness";

describe("the starters of an empty Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const withAi = (provider = true) =>
    useEnduragentStore.setState({
      onboarding: {
        ...READY_ONBOARDING,
        readiness: { provider, trainingData: true },
        configuration: {
          ...TEST_LLM_CONFIGURATION,
          active: provider
            ? { provider: "deepseek", model: "deepseek-chat", kind: "listed" }
            : null,
        },
      } as never,
    });
  const starters = () => document.querySelector("[data-starter-prompts]");

  it("show nothing once the conversation has a message, a waiting message or a hold, or before it loads", async () => {
    withAi();
    renderLocalized(<ChatView />);
    expect(starters(), "no starters flash before the conversation loads").toBeNull();
    const waiting: ChatState["waiting"] = [
      { kind: "message", submissionId: "m1", text: "Hi", attachments: [], answersQuestionId: null },
    ];
    for (const values of [
      { items: [turnItem(1)] },
      { waiting },
      { waiting, sending: { kind: "no-ai" } },
    ] satisfies Partial<ChatState>[]) {
      await act(() => chat.show(chatState(values)));
      expect(starters()).toBeNull();
    }
    await act(() => chat.show(chatState()));
    expect(starters()).not.toBeNull();
  });

  it("show nothing until an AI is saved", async () => {
    withAi(false);
    await act(() => chat.show(chatState()));
    renderLocalized(<ChatView />);
    expect(starters()).toBeNull();
  });
});
