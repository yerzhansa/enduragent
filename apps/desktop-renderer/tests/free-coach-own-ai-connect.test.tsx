import type { ChatState } from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { SetupCard } from "../src/ui/coach-chat/SetupCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import {
  mountWizard,
  panel,
  resetOnboardingStore,
  testBridge,
  TEST_LLM_CONFIGURATION,
  type TestBridge,
} from "./onboarding-harness";

// SC-007 for the lanes the end-to-end run cannot finish under the real-host block: picking ChatGPT
// or Claude Code under Or use your own AI reaches the same connect call as with Free Coach hidden.

const WAITING: ChatState["waiting"] = [
  {
    kind: "message",
    submissionId: "m1",
    text: "How should I train this week?",
    attachments: [],
    answersQuestionId: null,
  },
];

let chat: ReturnType<typeof startChatOnScreen>;
let stop: () => void = () => undefined;

function noAiBridge(claude: boolean): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  bridge.chatGptLogin.mockImplementation(() => new Promise(() => undefined));
  bridge.llmConfiguration.mockResolvedValue({
    ...TEST_LLM_CONFIGURATION,
    providers: [
      ...TEST_LLM_CONFIGURATION.providers,
      {
        provider: "claude-cli",
        defaultModel: "sonnet",
        models: [{ value: "sonnet", label: "Claude Sonnet" }],
      },
    ],
    active: null,
  });
  bridge.claudeCliStatus.mockResolvedValue(
    claude ? { state: "ready", email: "athlete@example.com" } : { state: "absent-binary" },
  );
  return bridge;
}

function freeCoachBridge(offered: boolean) {
  return {
    freeCoachOffered: vi.fn(async () => offered),
    freeCoachSignIn: vi.fn(() => new Promise<never>(() => undefined)),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
    freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
}

async function mount(input: {
  readonly offered: boolean;
  readonly claude: boolean;
  readonly waiting: boolean;
}) {
  const freeCoach = freeCoachBridge(input.offered);
  await act(() =>
    chat.show(
      chatState({
        waiting: input.waiting ? WAITING : [],
        sending: input.waiting ? { kind: "no-ai" } : { kind: "ready", capReachedUsd: null },
        freeCoach: FREE_COACH_SIGNED_OUT,
      }),
    ),
  );
  await act(async () => {
    stop = startFreeCoach(useEnduragentStore, freeCoach, { record: vi.fn() });
  });
  const bridge = noAiBridge(input.claude);
  const wizard = mountWizard({ bridge, placement: "coach" });
  wizard.rendered.rerender(<SetupCard />);
  await wizard.open();
  return { wizard, bridge, freeCoach };
}

function reply(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-coach-card="ai-needed"]');
  if (element === null) throw new Error("ai-needed card not found");
  return element;
}

function ownAiHeadingBefore(host: HTMLElement, button: HTMLElement): boolean {
  const heading = within(host).getByText("Or use your own AI");
  return Boolean(heading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING);
}

async function signInWithChatGpt(offered: boolean) {
  const user = userEvent.setup();
  const { wizard, bridge, freeCoach } = await mount({ offered, claude: false, waiting: true });
  const button = within(reply()).getByRole("button", { name: "Sign in with ChatGPT" });
  if (offered) expect(ownAiHeadingBefore(reply(), button)).toBe(true);
  await user.click(button);
  await waitFor(() => expect(bridge.chatGptLogin).toHaveBeenCalledOnce());
  const [request] = bridge.chatGptLogin.mock.calls[0] ?? [];
  wizard.controller.dispose();
  wizard.rendered.unmount();
  return { request, freeCoach, bridge };
}

async function useClaudeCode(offered: boolean) {
  const user = userEvent.setup();
  const { wizard, bridge, freeCoach } = await mount({ offered, claude: true, waiting: false });
  await user.click(screen.getByRole("button", { name: "Choose AI" }));
  const picker = await waitFor(() => {
    const found = panel("ai-picker");
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  const button = await within(picker).findByRole("button", { name: "Use Claude Code" });
  if (offered) expect(ownAiHeadingBefore(picker, button)).toBe(true);
  await user.click(button);
  await waitFor(() => expect(bridge.applyLlmSelection).toHaveBeenCalled());
  const calls = bridge.applyLlmSelection.mock.calls.map(([selection]) => selection);
  wizard.controller.dispose();
  wizard.rendered.unmount();
  return { calls, freeCoach, bridge };
}

beforeEach(() => {
  chat = startChatOnScreen();
});

afterEach(() => {
  stop();
  stop = () => undefined;
  chat.close();
  resetOnboardingStore();
  useEnduragentStore.setState({
    freeCoachFlows: FREE_COACH_FLOWS_START,
    freeCoachOwnAiRequested: false,
    activeView: "chat",
  });
  vi.restoreAllMocks();
});

describe("the own lanes under Or use your own AI connect as today (SC-007, US9.3)", () => {
  it("ChatGPT starts the same ChatGPT sign-in as with Free Coach hidden", async () => {
    const hidden = await signInWithChatGpt(false);
    chat.close();
    resetOnboardingStore();
    stop();
    chat = startChatOnScreen();
    const shown = await signInWithChatGpt(true);
    expect(Object.keys(shown.request ?? {}).sort()).toEqual(
      Object.keys(hidden.request ?? {}).sort(),
    );
    expect(shown.request).toEqual({ ...hidden.request, operationId: expect.any(String) });
    expect(shown.freeCoach.freeCoachSignIn).not.toHaveBeenCalled();
    expect(shown.bridge.openRouterSignIn).not.toHaveBeenCalled();
  });

  it("Claude Code applies the same Claude Code selection as with Free Coach hidden", async () => {
    const hidden = await useClaudeCode(false);
    chat.close();
    resetOnboardingStore();
    stop();
    chat = startChatOnScreen();
    const shown = await useClaudeCode(true);
    expect(shown.calls).toEqual(hidden.calls);
    expect(shown.calls).toContainEqual(expect.objectContaining({ provider: "claude-cli" }));
    expect(shown.freeCoach.freeCoachSignIn).not.toHaveBeenCalled();
  });
});
