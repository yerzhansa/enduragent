import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiFailedHold } from "@enduragent/coach-contract";
import { EMPTY_CHAT_SURFACE, type ChatActions } from "../src/state/chat-slice";
import { coachAiChoicesShown, coachSetup, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { AiNeededReply } from "../src/ui/chat/AiNeededCard";
import { KeyNotice } from "../src/ui/chat/Notice";
import { CoachSetupReceipt } from "../src/ui/onboarding/CoachSetupTimeline";
import { renderLocalized } from "./language-harness";

const WAITING = {
  id: "queued-1",
  text: "Plan my week around a Saturday race.",
  command: false,
  restored: false,
};

function failing(hold: Omit<AiFailedHold, "kind" | "access">) {
  const recheckHeldAi = vi.fn();
  const openOpenRouterCredits = vi.fn();
  useEnduragentStore.setState({
    onboarding: READY_ONBOARDING,
    chat: {
      ...EMPTY_CHAT_SURFACE,
      queued: [WAITING],
      queueHold: { kind: "ai-failed", access: "access-1", ...hold },
    },
    chatActions: { recheckHeldAi, openOpenRouterCredits } as Partial<ChatActions> as ChatActions,
  });
  return { recheckHeldAi, openOpenRouterCredits };
}

function notice(): HTMLElement {
  return screen.getByRole("alert");
}

function buttons(): readonly string[] {
  return [...notice().querySelectorAll("button, a")]
    .map((element) => element.textContent ?? "")
    .filter((text) => text.length > 0);
}

describe("the key failure notice (Boards 5, 5b)", () => {
  afterEach(() => {
    useEnduragentStore.setState({ chat: EMPTY_CHAT_SURFACE, chatActions: null });
    vi.restoreAllMocks();
  });

  it.each([
    {
      row: "OpenAI key, auth 401/403",
      hold: { errorKind: "auth", provider: "openai" },
      text: "OpenAI didn’t accept this key.",
      info: "ChatGPT plans and API keys",
      actions: ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Edit key"],
    },
    {
      row: "OpenAI key, billing",
      hold: { errorKind: "billing", provider: "openai" },
      text: "This OpenAI key has no API credit.",
      info: "ChatGPT plans and API keys",
      actions: ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Add API credit"],
    },
    {
      row: "Anthropic key, auth",
      hold: { errorKind: "auth", provider: "anthropic" },
      text: "Anthropic didn’t accept this key.",
      info: "Claude plans and API keys",
      actions: ["Sign in free with OpenRouter", "Edit key"],
    },
    {
      row: "Anthropic key, billing",
      hold: { errorKind: "billing", provider: "anthropic" },
      text: "This Anthropic key has no API credit.",
      info: null,
      actions: ["Sign in free with OpenRouter", "Add API credit"],
    },
    {
      row: "OpenRouter key, billing 402",
      hold: { errorKind: "billing", provider: "openrouter" },
      text: "This OpenRouter key has no credits.",
      info: null,
      actions: ["Add credits"],
    },
    {
      row: "any key, model 404",
      hold: { errorKind: "model", provider: "deepseek" },
      text: "This key can’t use the chosen model.",
      info: null,
      actions: ["Pick another model", "Edit key"],
    },
  ] as const)(
    "$row: says what failed and offers the Board 5b fixes",
    ({ hold, text, info, actions }) => {
      failing(hold);
      renderLocalized(<KeyNotice />);

      expect(notice()).toHaveTextContent(text);
      expect(buttons()).toEqual(actions);
      if (info === null) expect(notice().querySelector("[aria-label]")).toBeNull();
      else expect(screen.getByRole("button", { name: info })).toBeInTheDocument();
    },
  );

  it("KeyProblemStaysVisible (Board 5): the message waits with its caption and the receipt warns", () => {
    failing({ errorKind: "auth", provider: "openai" });
    renderLocalized(
      <>
        <CoachSetupReceipt
          receipt={{ kind: "ai", provider: "openai", occurredAtMs: null, state: "key-failed" }}
        />
        <AiNeededReply />
      </>,
    );

    expect(screen.getByText("Coach AI: OpenAI key not working")).toBeInTheDocument();
    expect(screen.getByText(WAITING.text)).toBeInTheDocument();
    expect(screen.getByText("Not sent · waits until your AI works")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More options" })).toBeNull();
  });

  it("rechecks the billing hold when the athlete comes back from adding credit", async () => {
    const user = userEvent.setup();
    const { recheckHeldAi } = failing({ errorKind: "billing", provider: "openai" });
    renderLocalized(<KeyNotice />);
    const link = screen.getByRole("link", { name: "Add API credit" });
    expect(link).toHaveAttribute("target", "_blank");
    link.addEventListener("click", (event) => event.preventDefault());

    await user.click(link);
    await user.click(link);
    expect(recheckHeldAi).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));

    expect(recheckHeldAi, "two clicks, one return, one recheck").toHaveBeenCalledOnce();
  });

  it("keeps Slice 6 starters and the AI choices away while a key problem holds a message", () => {
    failing({ errorKind: "billing", provider: "anthropic" });
    const state = useEnduragentStore.getState();
    expect(coachSetup(state).chooser).toBe("key-notice");
    expect(coachSetup(state).starters).toBeNull();
    expect(coachAiChoicesShown(state), "the notice is the fix, not a Choose AI surface").toBe(
      false,
    );
  });

  it("shows no notice while the AI works", () => {
    useEnduragentStore.setState({ onboarding: READY_ONBOARDING, chat: EMPTY_CHAT_SURFACE });
    renderLocalized(<KeyNotice />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
