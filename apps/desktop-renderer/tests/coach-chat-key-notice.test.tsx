import type { ChatState } from "@enduragent/coach-contract";
import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coachAiChoicesShown, coachSetup } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { NoticePlace } from "../src/ui/coach-chat/NoticePlace";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { READY_ONBOARDING } from "./onboarding-fixture";

const WAITING_TEXT = "Plan my week around a Saturday race.";
const WAITING: ChatState["waiting"] = [
  {
    kind: "message",
    submissionId: "m1",
    text: WAITING_TEXT,
    attachments: [],
    answersQuestionId: null,
  },
];

type Refused = Extract<ChatState["sending"], { kind: "ai-refused" }>;

let chat: ReturnType<typeof startChatOnScreen>;

async function failing(failure: Refused["failure"], provider: string) {
  useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
  await act(() =>
    chat.show(
      chatState({
        waiting: WAITING,
        sending: { kind: "ai-refused", failure, provider } as Refused,
      }),
    ),
  );
}

function notice(): HTMLElement {
  return screen.getByRole("alert");
}

function buttons(): readonly string[] {
  return [...notice().querySelectorAll("button, a")]
    .map((element) => element.textContent ?? "")
    .filter((text) => text.length > 0);
}

beforeEach(() => {
  chat = startChatOnScreen();
});
afterEach(() => chat.close());

describe("the key failure notice in the new Chat (Boards 5, 5b)", () => {
  it.each([
    {
      row: "OpenAI key, auth 401/403",
      hold: ["auth", "openai"],
      text: "OpenAI didn’t accept this key.",
      info: "ChatGPT plans and API keys",
      actions: ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Edit key"],
    },
    {
      row: "OpenAI key, billing",
      hold: ["billing", "openai"],
      text: "This OpenAI key has no API credit.",
      info: "ChatGPT plans and API keys",
      actions: ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Add API credit"],
    },
    {
      row: "Anthropic key, auth",
      hold: ["auth", "anthropic"],
      text: "Anthropic didn’t accept this key.",
      info: "Claude plans and API keys",
      actions: ["Sign in free with OpenRouter", "Edit key"],
    },
    {
      row: "Anthropic key, billing",
      hold: ["billing", "anthropic"],
      text: "This Anthropic key has no API credit.",
      info: null,
      actions: ["Sign in free with OpenRouter", "Add API credit"],
    },
    {
      row: "OpenRouter key, billing 402",
      hold: ["billing", "openrouter"],
      text: "This OpenRouter key has no credits.",
      info: null,
      actions: ["Add credits"],
    },
  ] as const)("$row: says what failed and offers the Board 5b fixes", async (row) => {
    await failing(row.hold[0], row.hold[1]);
    renderLocalized(<NoticePlace />);

    expect(notice()).toHaveTextContent(row.text);
    expect(buttons()).toEqual(row.actions);
    if (row.info === null) expect(notice().querySelector("[aria-label]")).toBeNull();
    else expect(screen.getByRole("button", { name: row.info })).toBeInTheDocument();
  });

  it("any key, model 404: says the chosen model is not available and offers another model (B12)", async () => {
    await failing("model", "deepseek");
    renderLocalized(<NoticePlace />);
    expect(notice()).toHaveTextContent("The chosen model isn’t available.");
    expect(buttons()).toEqual(["Pick another model"]);
  });

  it("KeyProblemStaysVisible (Board 5): the message waits and no AI choices show", async () => {
    await failing("auth", "openai");
    renderLocalized(<ChatView />);

    expect(screen.getByText(WAITING_TEXT)).toBeInTheDocument();
    expect(screen.getByText("Not sent · waits until your AI works")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More options" })).toBeNull();
  });

  it("keeps the starters and the AI choices away while a key problem holds a message", async () => {
    await failing("billing", "anthropic");
    const state = useEnduragentStore.getState();
    expect(coachSetup(state).chooser).toBe("key-notice");
    expect(coachSetup(state).starters).toBeNull();
    expect(coachAiChoicesShown(state), "the notice is the fix, not a Choose AI surface").toBe(
      false,
    );
  });

  it("shows no notice while the AI works", async () => {
    useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    await act(() => chat.show(chatState()));
    renderLocalized(<NoticePlace />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
