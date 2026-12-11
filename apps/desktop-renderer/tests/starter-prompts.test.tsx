import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_CHAT_SURFACE,
  type ChatActions,
  type ChatSurfaceState,
} from "../src/state/chat-slice";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { StarterPrompts } from "../src/ui/chat/StarterPrompts";
import { renderLocalized as render } from "./language-harness";

const EMPTY_CONVERSATION: ChatSurfaceState = { ...EMPTY_CHAT_SURFACE, hydrationStatus: "ready" };

function coach(
  patch: { readonly trainingData?: boolean; readonly chat?: Partial<ChatSurfaceState> } = {},
) {
  let finish: (sent: boolean) => void = () => undefined;
  const submit = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  useEnduragentStore.setState({
    onboarding: {
      ...READY_ONBOARDING,
      readiness: { provider: true, trainingData: patch.trainingData ?? true },
    },
    chat: { ...EMPTY_CONVERSATION, ...patch.chat },
    chatActions: { submit } as Partial<ChatActions> as ChatActions,
  });
  return { submit, finish: (sent: boolean) => finish(sent) };
}

function chips(): readonly string[] {
  const region = document.querySelector<HTMLElement>("[data-starter-prompts]");
  return region === null
    ? []
    : within(region)
        .getAllByRole("button")
        .map((button) => button.textContent ?? "");
}

describe("starter prompts in an empty Coach conversation", () => {
  afterEach(() => {
    useEnduragentStore.setState({
      onboarding: CLOSED_ONBOARDING,
      chat: EMPTY_CHAT_SURFACE,
      chatActions: null,
    });
  });

  it("Board 6a: with rides, offers ride starters under Try asking", () => {
    coach();
    render(<StarterPrompts />);
    expect(screen.getByText("Try asking")).toBeInTheDocument();
    expect(chips()).toEqual([
      "Review my latest ride",
      "Build a training plan",
      "How’s my form this week?",
    ]);
  });

  it("Board 6b: with no training data, offers starters that need no ride data", () => {
    coach({ trainingData: false });
    render(<StarterPrompts />);
    expect(chips()).toEqual([
      "Build a training plan",
      "What should I ride today?",
      "How do I find my FTP?",
    ]);
  });

  it("sends a starter once through the composer's send action, however often it is pressed", async () => {
    const user = userEvent.setup();
    const { submit, finish } = coach();
    render(<StarterPrompts />);
    const starter = screen.getByRole("button", { name: "Review my latest ride" });
    await user.click(starter);
    await user.click(starter);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("Review my latest ride");
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    await act(async () => finish(false));
    expect(starter).toBeEnabled();
  });

  it("shows nothing once the conversation has a message, a queued message or a hold", () => {
    coach({
      chat: {
        queued: [{ id: "queued-1", text: "Hi", command: false, restored: false }],
      },
    });
    const view = render(<StarterPrompts />);
    expect(document.querySelector("[data-starter-prompts]")).toBeNull();
    act(() => {
      coach({ chat: { queueHold: { kind: "no-ai" } } });
    });
    view.rerender(<StarterPrompts />);
    expect(document.querySelector("[data-starter-prompts]")).toBeNull();
    act(() => {
      coach({ chat: { hydrationStatus: "loading" } });
    });
    view.rerender(<StarterPrompts />);
    expect(
      document.querySelector("[data-starter-prompts]"),
      "no starters flash before history loads",
    ).toBeNull();
  });

  it("shows nothing until an AI is saved", () => {
    coach();
    act(() => {
      useEnduragentStore.setState({
        onboarding: { ...READY_ONBOARDING, readiness: { provider: false, trainingData: true } },
      });
    });
    render(<StarterPrompts />);
    expect(document.querySelector("[data-starter-prompts]")).toBeNull();
  });
});
