import type { ChatState } from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenRouterSignInResult } from "../src/onboarding/bridge";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { SetupCard } from "../src/ui/coach-chat/SetupCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import {
  mountWizard,
  panel,
  resetOnboardingStore,
  rowSubtitle,
  testBridge,
  TEST_LLM_CONFIGURATION,
  type TestBridge,
} from "./onboarding-harness";

const FIRST = "How should I train this week?";
const WAITING: ChatState["waiting"] = [
  { kind: "message", submissionId: "m1", text: FIRST, attachments: [], answersQuestionId: null },
];

function noAiBridge(): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  bridge.llmConfiguration.mockResolvedValue({ ...TEST_LLM_CONFIGURATION, active: null });
  bridge.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
  return bridge;
}

let chat: ReturnType<typeof startChatOnScreen>;

async function waitingChat(held: boolean): Promise<void> {
  await act(() =>
    chat.show(
      chatState({
        waiting: WAITING,
        sending: held ? { kind: "no-ai" } : { kind: "ready", capReachedUsd: null },
      }),
    ),
  );
}

async function mountCoach(bridge: TestBridge) {
  const wizard = mountWizard({ bridge, placement: "coach", createOperationId: () => "op-1" });
  wizard.rendered.rerender(
    <>
      <SetupCard />
      <textarea id="message" aria-label="Message" />
      <button type="button">Elsewhere</button>
    </>,
  );
  await wizard.open();
  return wizard;
}

function reply(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-coach-card="ai-needed"]');
  if (element === null) throw new Error("ai-needed card not found");
  return element;
}

function setupCard(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-coach-card="setup"]');
  if (element === null) throw new Error("Setup card not found");
  return element;
}

const AI_CHOICES = ["Sign in free with OpenRouter", "Sign in with ChatGPT", "More options"];

function aiChoicesOnScreen(): readonly string[] {
  return [...AI_CHOICES, "Choose AI"].filter(
    (name) => screen.queryAllByRole("button", { name }).length > 0,
  );
}

describe("the reply that asks for an AI in the new Chat", () => {
  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => {
    chat.close();
    resetOnboardingStore();
    vi.restoreAllMocks();
  });

  it("OnePlaceToChooseAI (Board 3): offers AI choices only in the reply below the waiting message", async () => {
    await waitingChat(true);
    const wizard = await mountCoach(noAiBridge());

    expect(screen.getByRole("region", { name: "Choose an AI to get a reply" })).toBe(reply());
    expect(within(reply()).getByText("Choose an AI to get my reply.")).toBeInTheDocument();
    expect(aiChoicesOnScreen()).toEqual(AI_CHOICES);
    expect(within(reply()).getByRole("button", { name: AI_CHOICES[0] })).toBeEnabled();
    expect(rowSubtitle("ai")).toBe("Choose one in the reply below.");
    expect(within(setupCard()).queryAllByRole("button", { name: "Choose AI" })).toHaveLength(0);
    wizard.controller.dispose();
  });

  it("asks for nothing in a reply when no message waits for an AI", async () => {
    await waitingChat(false);
    const wizard = await mountCoach(noAiBridge());

    expect(document.querySelector('[data-coach-card="ai-needed"]')).toBeNull();
    expect(within(setupCard()).getAllByRole("button", { name: "Choose AI" })).toHaveLength(1);
    wizard.controller.dispose();
  });

  it("OneSignInAtATime (Board 3c): an OpenRouter sign-in replaces every AI choice with its progress", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(() => new Promise(() => undefined));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));

    await waitFor(() => expect(bridge.openRouterSignIn).toHaveBeenCalledOnce());
    expect(screen.getByRole("region", { name: "Signing in to OpenRouter" })).toBe(reply());
    expect(
      within(reply()).getByText(
        "Finish signing in with OpenRouter in your browser to get my reply.",
      ),
    ).toBeInTheDocument();
    expect(within(reply()).getByRole("status")).toHaveTextContent("Waiting for browser…");
    expect(aiChoicesOnScreen()).toEqual([]);
    expect(screen.getAllByRole("button", { name: "Cancel sign-in" })).toHaveLength(1);
    expect(document.querySelector("[data-openrouter-state]")).toBeNull();
    expect(rowSubtitle("ai")).toBe("Signing in to OpenRouter in the reply below.");

    await user.click(within(reply()).getByRole("button", { name: "Open the sign-in page again" }));
    expect(bridge.reopenOpenRouterSignIn).toHaveBeenCalledWith("op-1");
    wizard.controller.dispose();
  });

  it("OneSignInAtATime: Cancel sign-in brings back the three choices", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    let settle: ((result: OpenRouterSignInResult) => void) | undefined;
    bridge.openRouterSignIn.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    bridge.cancelOpenRouterSignIn.mockImplementation(async (operationId) => {
      settle?.({ status: "refused", operationId, reason: "cancelled" });
      return true;
    });
    await waitingChat(true);
    const wizard = await mountCoach(bridge);
    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));
    await waitFor(() => expect(aiChoicesOnScreen()).toEqual([]));

    await user.click(within(reply()).getByRole("button", { name: "Cancel sign-in" }));

    await waitFor(() => expect(aiChoicesOnScreen()).toEqual(AI_CHOICES));
    expect(bridge.cancelOpenRouterSignIn).toHaveBeenCalledWith("op-1");
    expect(screen.getByRole("region", { name: "Choose an AI to get a reply" })).toBe(reply());
    expect(rowSubtitle("ai")).toBe("Choose one in the reply below.");
    wizard.controller.dispose();
  });

  it("OneSignInAtATime: Completing sign-in… hides Cancel and the reopen link", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(() => new Promise(() => undefined));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);
    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));
    await waitFor(() => expect(within(reply()).getByRole("status")).toBeInTheDocument());

    act(() => bridge.emitOpenRouterProgress({ operationId: "op-1", phase: "completing-sign-in" }));

    expect(within(reply()).getByRole("status")).toHaveTextContent("Completing sign-in…");
    expect(within(reply()).queryByRole("button", { name: "Cancel sign-in" })).toBeNull();
    expect(
      within(reply()).queryByRole("button", { name: "Open the sign-in page again" }),
    ).toBeNull();
    expect(aiChoicesOnScreen()).toEqual([]);
    wizard.controller.dispose();
  });

  it("announces each sign-in phase from a status line that was already on screen", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(() => new Promise(() => undefined));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);
    const status = within(reply()).getByRole("status");
    expect(status).toHaveTextContent("");

    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));
    await waitFor(() => expect(status).toHaveTextContent("Waiting for browser…"));
    act(() => bridge.emitOpenRouterProgress({ operationId: "op-1", phase: "completing-sign-in" }));

    expect(status).toHaveTextContent("Completing sign-in…");
    expect(within(reply()).getByRole("status")).toBe(status);
    wizard.controller.dispose();
  });

  // Fails until the focus fix lands: the new card leaves focus on the page body.
  it.fails("moves focus to the message box when Completing sign-in… removes Cancel", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(() => new Promise(() => undefined));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);
    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));
    const cancel = await within(reply()).findByRole("button", { name: "Cancel sign-in" });
    await waitFor(() => expect(cancel).toHaveFocus());

    act(() => bridge.emitOpenRouterProgress({ operationId: "op-1", phase: "completing-sign-in" }));

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    wizard.controller.dispose();
  });

  // Fails until the focus fix lands: the new card leaves focus on the page body.
  it.fails("moves focus to the message box when the reply goes away from under it, and only then", async () => {
    await waitingChat(true);
    const wizard = await mountCoach(noAiBridge());
    within(reply()).getByRole("button", { name: "More options" }).focus();

    await waitingChat(false);

    expect(document.querySelector('[data-coach-card="ai-needed"]')).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();

    await waitingChat(true);
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    await waitingChat(false);
    expect(elsewhere).toHaveFocus();
    wizard.controller.dispose();
  });

  it("OneSignInAtATime: a ChatGPT sign-in shows its progress with no reopen link", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.chatGptLogin.mockImplementation(() => new Promise(() => undefined));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in with ChatGPT" }));

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Signing in to ChatGPT" })).toBe(reply()),
    );
    expect(within(reply()).getByRole("status")).toHaveTextContent("Waiting for browser…");
    expect(within(reply()).getByRole("button", { name: "Cancel sign-in" })).toBeEnabled();
    expect(
      within(reply()).queryByRole("button", { name: "Open the sign-in page again" }),
    ).toBeNull();
    expect(aiChoicesOnScreen()).toEqual([]);
    expect(rowSubtitle("ai")).toBe("Signing in to ChatGPT in the reply below.");
    wizard.controller.dispose();
  });

  it("WaitingMessageNeverStuck: when the browser cannot hand sign-in back, the reply offers the paste-code step", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(async ({ operationId }) => ({
      status: "awaiting-code",
      operationId,
    }));
    bridge.useCopiedOpenRouterCode.mockResolvedValueOnce({
      status: "refused",
      operationId: "op-1",
      reason: "clipboard-no-code",
    });
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));

    const useCode = await within(reply()).findByRole("button", { name: "Use copied code" });
    expect(within(reply()).getByText("Sign in with a code")).toBeInTheDocument();
    expect(useCode).toBeEnabled();
    expect(within(reply()).getByRole("button", { name: "Cancel sign-in" })).toBeEnabled();
    expect(aiChoicesOnScreen()).toEqual([]);
    expect(rowSubtitle("ai")).toBe("Signing in to OpenRouter in the reply below.");

    await user.click(useCode);

    expect(bridge.useCopiedOpenRouterCode).toHaveBeenCalledWith("op-1");
    expect(
      await within(reply()).findByText(
        "Your clipboard does not hold an OpenRouter code. Copy the code from the browser, then choose Use copied code again.",
      ),
    ).toBeInTheDocument();
    expect(within(reply()).getByRole("button", { name: "Use copied code" })).toBeEnabled();
    wizard.controller.dispose();
  });

  it("WaitingMessageNeverStuck: an unfinished OpenRouter sign-in says so and offers Try again and the other choices", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn
      .mockImplementationOnce(async ({ operationId }) => ({
        status: "refused",
        operationId,
        reason: "not-finished",
      }))
      .mockImplementation(() => new Promise(() => undefined));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));

    expect(
      await within(reply()).findByText(
        "Sign-in was not finished in the browser. Try again when you are ready.",
      ),
    ).toBeInTheDocument();
    expect(aiChoicesOnScreen()).toEqual(AI_CHOICES);
    expect(rowSubtitle("ai")).toBe("Choose one in the reply below.");

    await user.click(within(reply()).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(bridge.openRouterSignIn).toHaveBeenCalledTimes(2));
    expect(within(reply()).getByText("Waiting for browser…")).toBeInTheDocument();
    wizard.controller.dispose();
  });

  it("WaitingMessageNeverStuck: a saved OpenRouter key that did not start offers Retry activation in the reply", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(async ({ operationId }) => ({
      status: "refused",
      operationId,
      reason: "saved-not-active",
    }));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));

    expect(
      await within(reply()).findByText(
        "Signed in, but the coach could not start. Retry without signing in again.",
      ),
    ).toBeInTheDocument();
    expect(aiChoicesOnScreen()).toEqual(AI_CHOICES);
    bridge.applyLlmSelection.mockClear();

    await user.click(within(reply()).getByRole("button", { name: "Retry activation" }));

    await waitFor(() =>
      expect(bridge.applyLlmSelection).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "openrouter" }),
      ),
    );
    expect(bridge.openRouterSignIn).toHaveBeenCalledOnce();
    wizard.controller.dispose();
  });

  it("WaitingMessageNeverStuck: a refused ChatGPT sign-in says why and brings back the choices", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.chatGptLogin.mockImplementationOnce(async ({ operationId }) => ({
      status: "refused",
      operationId,
      reason: "timed-out",
    }));
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in with ChatGPT" }));

    await waitFor(() =>
      expect(within(reply()).getByRole("status")).toHaveTextContent(
        "ChatGPT sign-in timed out. Retry when you are ready.",
      ),
    );
    expect(aiChoicesOnScreen()).toEqual(AI_CHOICES);
    expect(screen.getByRole("region", { name: "Choose an AI to get a reply" })).toBe(reply());

    await user.click(within(reply()).getByRole("button", { name: "More options" }));
    expect(within(reply()).getByRole("status")).toHaveTextContent("");
    wizard.controller.dispose();
  });

  it("does not call a cancelled ChatGPT sign-in a failure", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in with ChatGPT" }));

    await waitFor(() => expect(bridge.chatGptLogin).toHaveBeenCalledOnce());
    await waitFor(() => expect(aiChoicesOnScreen()).toEqual(AI_CHOICES));
    expect(within(reply()).getByRole("status")).toHaveTextContent("");
    wizard.controller.dispose();
  });

  it("WaitingMessageNeverStuck: a ChatGPT sign-in whose coach did not start offers Retry activation", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.chatGptLogin.mockImplementationOnce(async ({ operationId }) => ({
      status: "stored",
      operationId,
    }));
    bridge.applyLlmSelection.mockResolvedValue({
      status: "refused",
      reason: "runtime-unavailable",
    });
    await waitingChat(true);
    const wizard = await mountCoach(bridge);

    await user.click(within(reply()).getByRole("button", { name: "Sign in with ChatGPT" }));

    await waitFor(() =>
      expect(within(reply()).getByRole("status")).toHaveTextContent(
        "Signed in, but the coach could not be activated. Retry without signing in again.",
      ),
    );
    expect(aiChoicesOnScreen()).toEqual(AI_CHOICES);
    const calls = bridge.applyLlmSelection.mock.calls.length;

    await user.click(within(reply()).getByRole("button", { name: "Retry activation" }));

    await waitFor(() => expect(bridge.applyLlmSelection.mock.calls.length).toBe(calls + 1));
    wizard.controller.dispose();
  });

  it("reuses a saved OpenRouter key instead of signing in again", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.credentialStatuses.mockResolvedValue([
      { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
    ]);
    await waitingChat(true);
    const wizard = await mountCoach(bridge);
    bridge.credentialStatuses.mockResolvedValue([
      { slot: "openrouter", state: "configured", runtimeState: "active" },
    ]);

    await user.click(within(reply()).getByRole("button", { name: "Sign in free with OpenRouter" }));

    await waitFor(() =>
      expect(bridge.applyLlmSelection).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "openrouter" }),
      ),
    );
    expect(bridge.openRouterSignIn).not.toHaveBeenCalled();
    wizard.controller.dispose();
  });

  it("puts the AI choice back when the reply leaves with the API key panel open", async () => {
    const user = userEvent.setup();
    await waitingChat(true);
    const wizard = await mountCoach(noAiBridge());
    const chosen = (): string | undefined =>
      useEnduragentStore.getState().onboarding.draft?.provider.provider;
    act(() => useEnduragentStore.getState().onboardingActions?.selectProvider("openai-codex"));
    expect(chosen()).toBe("openai-codex");
    await user.click(within(reply()).getByRole("button", { name: "More options" }));
    await user.click(within(reply()).getByRole("button", { name: "Use an API key instead" }));
    expect(panel("api-key")).not.toBeNull();
    expect(chosen()).toBe("anthropic");

    await waitingChat(false);

    expect(document.querySelector('[data-coach-card="ai-needed"]')).toBeNull();
    expect(chosen()).toBe("openai-codex");
    wizard.controller.dispose();
  });

  it("OnePlaceToChooseAI: More options opens the Board 2 picker inside the reply, not in the Setup card", async () => {
    const user = userEvent.setup();
    await waitingChat(true);
    const wizard = await mountCoach(noAiBridge());

    await user.click(within(reply()).getByRole("button", { name: "More options" }));

    const picker = panel("ai-picker");
    expect(picker).not.toBeNull();
    expect(reply().contains(picker)).toBe(true);
    expect(within(setupCard()).queryAllByRole("button", { name: "Choose AI" })).toHaveLength(0);

    await user.click(within(picker as HTMLElement).getByRole("button", { name: "Cancel" }));
    expect(panel("ai-picker")).toBeNull();
    expect(aiChoicesOnScreen()).toEqual(AI_CHOICES);
    wizard.controller.dispose();
  });
});

describe("the waiting message in the new Chat", () => {
  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => {
    chat.close();
    resetOnboardingStore();
  });

  it("puts the reply that asks for an AI after the waiting message", async () => {
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: {
        ...READY_ONBOARDING,
        open: true,
        readiness: { provider: false, trainingData: false },
      },
    });
    await waitingChat(true);
    renderLocalized(<ChatView />);

    const message = screen.getByText(FIRST);
    const asks = reply();
    const before = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(message, asks), "the reply comes after the waiting message").toBe(true);
  });
});
