import type { ChatState, FreeCoachKeySaveRefusal, FreeCoachView } from "@enduragent/coach-contract";
import { act, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { FreeCoachBridge, FreeCoachSignInAnswer } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { useEnduragentStore } from "../src/state/store";
import { SetupCard } from "../src/ui/coach-chat/SetupCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import {
  mountWizard,
  resetOnboardingStore,
  testBridge,
  TEST_LLM_CONFIGURATION,
  type TestBridge,
} from "./onboarding-harness";

const WAITING: ChatState["waiting"] = [
  {
    kind: "message",
    submissionId: "m1",
    text: "How should I train this week?",
    attachments: [],
    answersQuestionId: null,
  },
];

export const SIGNING_IN: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "signing-in",
  signIn: { phase: "waiting-for-browser" },
};

export const DELETING: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "deleting",
  usedBefore: true,
  erase: { phase: "google-for-erase" },
};

export const NO_CREDITS_KEPT: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  usedBefore: true,
  lastFailure: { kind: "no-credits" },
};

export const PAUSED: FreeCoachView = { ...FREE_COACH_SIGNED_OUT, state: "paused" };

export const failed = (reason: "not-finished" | "failed" | "rate-limited" | "unavailable") =>
  ({ ...FREE_COACH_SIGNED_OUT, lastFailure: { kind: "sign-in", reason } }) as const;

export const notSaved = (refusal: FreeCoachKeySaveRefusal) =>
  ({
    ...FREE_COACH_SIGNED_OUT,
    lastFailure: { kind: "sign-in", reason: "not-saved", refusal },
  }) as const;
export const NOT_SAVED =
  "Google sign-in worked, but this Mac couldn’t save your Free Coach sign-in.";
export const KEYCHAIN =
  "macOS encryption is unavailable. Make sure Keychain is available, then try again.";

let chat: ReturnType<typeof startChatOnScreen>;
let stop: () => void = () => undefined;

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function freeCoachBridge() {
  let pending = deferred<FreeCoachSignInAnswer>();
  const bridge = {
    freeCoachOffered: vi.fn(async () => true),
    freeCoachSignIn: vi.fn(() => pending.promise),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
    freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
  return {
    bridge,
    async answer(answer: FreeCoachSignInAnswer, feed: FreeCoachView) {
      setFeed(feed);
      await act(async () => {
        pending.resolve(answer);
        await pending.promise;
      });
      pending = deferred<FreeCoachSignInAnswer>();
    },
  };
}

export function setFeed(feed: FreeCoachView, waiting = true): void {
  act(() => {
    chat.show(
      chatState({
        waiting: waiting ? WAITING : [],
        sending: waiting ? { kind: "no-ai" } : { kind: "ready", capReachedUsd: null },
        freeCoach: feed,
      }),
    );
  });
}

export function noAiBridge(
  active: "openrouter" | null = null,
  chatGpt: "cancelled" | "timed-out" = "cancelled",
): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: chatGpt }) as never);
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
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
    active:
      active === null
        ? null
        : { provider: active, model: "deepseek/deepseek-v4-flash", kind: "listed" },
  });
  bridge.claudeCliStatus.mockResolvedValue({ state: "not-logged-in" });
  return bridge;
}

export function keyBridge(provider: "openrouter" | "anthropic" = "openrouter"): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  const model = provider === "openrouter" ? "deepseek/deepseek-v4-flash" : "claude-sonnet-4-6";
  bridge.llmConfiguration.mockResolvedValue({
    ...TEST_LLM_CONFIGURATION,
    active: { provider, model, kind: "listed" },
  });
  bridge.credentialStatuses.mockResolvedValue([
    { slot: provider, state: "configured", runtimeState: "active" },
  ] as never);
  return bridge;
}

export function shareUsage(): void {
  act(() => {
    useEnduragentStore.setState({
      usage: {
        view: { canSend: true, sharing: true, lock: null, checkInOffBy: null },
        busy: false,
      },
    });
  });
}

export async function startFlows() {
  const fake = freeCoachBridge();
  const recorder = { record: vi.fn() };
  await act(async () => {
    stop = startFreeCoach(useEnduragentStore, fake.bridge, recorder);
  });
  return { ...fake, recorder };
}

export async function mountReply(
  onboarding: TestBridge = noAiBridge(),
  feed = FREE_COACH_SIGNED_OUT,
) {
  setFeed(feed);
  const flows = await startFlows();
  const wizard = mountWizard({ bridge: onboarding, placement: "coach" });
  wizard.rendered.rerender(
    <>
      <SetupCard />
      <textarea aria-label="Message" />
    </>,
  );
  await wizard.open();
  return { ...flows, wizard };
}

export async function mountSettings(feed = FREE_COACH_SIGNED_OUT, bridge = keyBridge()) {
  setFeed(feed, false);
  const flows = await startFlows();
  act(() => useEnduragentStore.setState({ activeView: "settings" }));
  const wizard = mountWizard({ bridge, placement: "settings" });
  await wizard.open();
  return { ...flows, wizard };
}

export function expectFocusOn(target: HTMLElement | null): void {
  expect(target).not.toBeNull();
  expect(target).toBeEnabled();
  expect(document.activeElement).toBe(target);
}

export const trigger = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-setup-trigger="ai"]');

export async function useLane(
  user: ReturnType<typeof userEvent.setup>,
  picker: HTMLElement,
  lane: "openai-codex" | "openrouter",
): Promise<void> {
  const option = (): HTMLElement =>
    picker.querySelector<HTMLElement>(`[data-coach-ai-option="${lane}"]`) as HTMLElement;
  await user.click(within(option()).getByRole("radio"));
  const action = within(option())
    .getAllByRole("button")
    .find((entry) => entry.dataset.slot !== "info-tooltip-trigger");
  await user.click(action as HTMLElement);
}

export const reply = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[data-coach-card="ai-needed"]');
  if (element === null) throw new Error("ai-needed card not found");
  return element;
};
export const result = (): HTMLElement | null => document.querySelector("[data-free-coach-result]");
export const google = (host: HTMLElement = document.body): HTMLElement =>
  within(host).getByRole("button", { name: "Continue with Google (Free Coach)" });

export function useSignInScreen(): void {
  beforeEach(() => {
    chat = startChatOnScreen();
  });

  afterEach(() => {
    stop();
    stop = () => undefined;
    chat.close();
    resetOnboardingStore();
    useEnduragentStore.setState({
      activeView: "chat",
      freeCoachFlows: FREE_COACH_FLOWS_START,
      freeCoachOwnAiRequested: false,
      usage: USAGE_SURFACE_START,
    });
    vi.restoreAllMocks();
  });
}
