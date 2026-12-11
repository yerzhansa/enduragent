import type { TurnEvent } from "@enduragent/coach-contract";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { msg, type Message } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { LanguageProvider } from "@enduragent/i18n/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reduceChatState, type ChatState } from "../src/chat/message-state";
import type { OnboardingController } from "../src/onboarding/controller";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE, type ChatActions } from "../src/state/chat-slice";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_CHAT_STATE } from "../src/turn-state";
import { Notice } from "../src/ui/chat/Notice";
import { Transcript } from "../src/ui/chat/Transcript";

type ErrorKind = Extract<TurnEvent, { type: "error" }>["kind"];

const english = await createPhrasebook({ tag: "en", locale: "en-GB" });
const italian = await createPhrasebook({ tag: "it", locale: "it-IT" });
const prompt = "How hard should today's ride be?";

const CASES = [
  {
    kind: "subscription-signed-out",
    message: msg("coach.error.reauthSetup", { provider: "Claude Code" }),
  },
  {
    kind: "provider-credits",
    message: msg("coach.error.providerCredits", { provider: "DeepSeek" }),
  },
  {
    kind: "model-unavailable",
    message: msg("coach.error.modelUnavailable", { provider: "DeepSeek" }),
  },
] as const;

beforeEach(() => {
  useEnduragentStore.setState({
    onboarding: READY_ONBOARDING,
    chat: EMPTY_CHAT_SURFACE,
    chatActions: { openOpenRouterCredits: vi.fn(), retry: vi.fn() } as unknown as ChatActions,
    onboardingActions: null,
  });
});

function failedTurn(kind: ErrorKind, message: Message): ChatState {
  const submitted = reduceChatState(EMPTY_CHAT_STATE, {
    type: "submit",
    requestKey: 1,
    occurredAtMs: 0,
    userMessage: prompt,
    userMessageId: "athlete-1",
    assistantMessageId: "coach-1",
    includeUser: true,
  });
  return reduceChatState(submitted, {
    type: "event",
    requestKey: 1,
    event: {
      type: "error",
      turnId: "turn-1",
      chatId: "desktop",
      error_class: "unknown",
      kind,
      athleteMessage: english.say(message),
      message,
      overflowAttempts: 0,
      timeoutAttempts: 0,
      rateLimitAttempts: 0,
      duration_ms: 0,
      compactions: 0,
    },
  });
}

function publish(state: ChatState): void {
  createChatViewAdapter({
    bufferStreaming: false,
    publish: (next) => useEnduragentStore.getState().setChatSurface(next),
  }).view.render(state);
}

function showNotice(state: ChatState) {
  publish(state);
  return render(
    <LanguageProvider tag="en" locale="en-GB" phrasebook={english}>
      <Notice />
    </LanguageProvider>,
  );
}

function showFailure(kind: ErrorKind, message: Message, tag: "en" | "it" = "en") {
  publish({ ...failedTurn(kind, message), status: "interrupted" });
  return render(
    <LanguageProvider
      tag={tag}
      locale={tag === "en" ? "en-GB" : "it-IT"}
      phrasebook={tag === "en" ? english : italian}
    >
      <Transcript />
    </LanguageProvider>,
  );
}

describe("Chat failure notices", () => {
  it.each(CASES)("shows the $kind notice under the kept message", async ({ kind, message }) => {
    const view = showFailure(kind, message);
    const copy = english.say(message);

    const notice = view.container.querySelector(".chat-error-notice");
    expect(notice, `the ${kind} failure shows no notice under the message`).not.toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent(copy);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText(prompt)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry message" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Add credits" })).toBeNull();
    expect(useEnduragentStore.getState().chat.noticeAddCredits).toBe(false);
  });

  it("shows OpenRouter's privacy block with its fixes instead of the inline retry line", async () => {
    const user = userEvent.setup();
    const openRouter = { addCredits: vi.fn(), openPrivacySettings: vi.fn() };
    useEnduragentStore.setState({
      onboardingActions: { openRouter } as unknown as OnboardingController,
    });
    const view = showFailure("openrouter-free-data-policy", msg("coach.error.unknown"));
    await act(async () => {});

    expect(useEnduragentStore.getState().chat.messages[0]).toMatchObject({
      role: "athlete",
      retry: true,
      errorNotice: "free-model-blocked",
    });
    const notice = view.container.querySelector<HTMLElement>('[data-free-model-notice="blocked"]');
    expect(notice).not.toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(within(notice!).getByRole("alert")).toHaveTextContent(
      "OpenRouter’s privacy settings block its free models.",
    );
    expect(
      within(notice!).getByRole("button", { name: "How to allow free models" }),
    ).toBeInTheDocument();
    expect(
      within(notice!)
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((text) => text !== ""),
    ).toEqual(["Open privacy settings", "Add credits", "Retry message"]);
    expect(screen.getByText(prompt)).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Retry message" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Discard message" })).toBeNull();

    await user.click(within(notice!).getByRole("button", { name: "Open privacy settings" }));
    await user.click(within(notice!).getByRole("button", { name: "Add credits" }));
    await user.click(within(notice!).getByRole("button", { name: "Retry message" }));
    expect(openRouter.openPrivacySettings).toHaveBeenCalledOnce();
    expect(openRouter.addCredits).toHaveBeenCalledOnce();
    expect(useEnduragentStore.getState().chatActions?.retry).toHaveBeenCalledOnce();
  });

  it("says what went wrong in the rider's language", async () => {
    const message = CASES[2].message;
    const view = showFailure("model-unavailable", message, "it");

    const translated = italian.say(message);
    expect(translated).not.toBe(english.say(message));
    const shownText = await screen.findByText(translated);
    expect(view.container.querySelector(".chat-error-notice")).toContainElement(shownText);
  });

  it("keeps a rejected API key on the quiet failure line", async () => {
    const view = showFailure("provider-auth", msg("coach.error.providerCredentials"));
    await act(async () => {});

    expect(view.container.querySelector(".chat-error-notice")).toBeNull();
    expect(screen.getByRole("alert")).toHaveClass("sr-only");
    expect(screen.getByRole("button", { name: "Retry message" })).toBeEnabled();
  });

  it("shows no red alert beside a reply that arrived after an error", async () => {
    const providerDown = msg("coach.error.providerDown");
    const savedReply = english.say("coach.fallback.writesSaved");
    const answered = reduceChatState(
      reduceChatState(failedTurn("provider-down", providerDown), {
        type: "event",
        requestKey: 1,
        event: { type: "final-text", turnId: "turn-1", text: savedReply },
      }),
      { type: "complete", requestKey: 1 },
    );
    showNotice(answered);
    await act(async () => {});

    expect(answered.status).toBe("idle");
    expect(
      screen.queryByRole("alert"),
      "a red alert stays beside a reply that arrived fine",
    ).toBeNull();
    expect(screen.queryByText(english.say(providerDown))).toBeNull();
  });

  it("keeps the red alert when a send fails with no reply", async () => {
    const providerDown = msg("coach.error.providerDown");
    showNotice(
      reduceChatState(failedTurn("provider-down", providerDown), {
        type: "fail",
        requestKey: 1,
        copy: "The coach couldn't answer.",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(english.say(providerDown));
  });
});
