import type { ChatState, FreeCoachView } from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { NoticePlace } from "../src/ui/coach-chat/NoticePlace";
import type { UsageEventRecorder, UsageEventsView } from "../src/usage-events/types";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import {
  mountWizard,
  resetOnboardingStore,
  testBridge,
  TEST_LLM_CONFIGURATION,
} from "./onboarding-harness";
import { READY_ONBOARDING } from "./onboarding-fixture";

const FREE = "enduragent-free";
const USED_UP = "Your free credits are used up.";
const NOT_ENOUGH = "Not enough free credits left for a reply.";
const OTHER_DEVICE = "Free Coach is signed in on another device.";
const UNAVAILABLE = "Free Coach is unavailable right now.";
const BUY_MESSAGE = "Credit packs aren’t ready yet, so connect your own AI to keep coaching.";
const USAGE_ON: UsageEventsView = { canSend: true, sharing: true, lock: null, checkInOffBy: null };
const WAITING: ChatState["waiting"] = [
  {
    kind: "message",
    submissionId: "m1",
    text: "Plan my week around a Saturday race.",
    attachments: [],
    answersQuestionId: null,
  },
];

type Refused = Extract<ChatState["sending"], { kind: "ai-refused" }>;
const held = (failure: Refused["failure"]): Refused =>
  ({ kind: "ai-refused", failure, provider: FREE }) as Refused;
const READY: ChatState["sending"] = { kind: "ready", capReachedUsd: null };

const feed = (values: Partial<FreeCoachView>): FreeCoachView => ({
  ...FREE_COACH_SIGNED_OUT,
  selected: true,
  keyStored: true,
  usedBefore: true,
  ...values,
});

const fakeBridge = (): FreeCoachBridge => ({
  freeCoachOffered: vi.fn(async () => true),
  freeCoachSignIn: vi.fn(() => new Promise<never>(() => undefined)),
  freeCoachCancel: vi.fn(async () => true),
  freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
  freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
  freeCoachReadCatalog: vi.fn(async () => true),
});

let chat: ReturnType<typeof startChatOnScreen>;
let bridge: FreeCoachBridge;
let record: ReturnType<typeof vi.fn<UsageEventRecorder["record"]>>;
let stop: () => void;

async function showNotice(values: Partial<ChatState>): Promise<void> {
  await act(() => chat.show(chatState(values)));
  renderLocalized(<NoticePlace />);
}

function notice(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-chat-notice]");
}

function buttonsIn(element: HTMLElement | null): HTMLButtonElement[] {
  return [...(element?.querySelectorAll("button") ?? [])].filter(
    (button) => (button.textContent ?? "").length > 0,
  );
}

const labels = (element: HTMLElement | null): string[] =>
  buttonsIn(element).map((button) => button.textContent ?? "");

const button = (name: string): HTMLButtonElement => {
  const found = buttonsIn(notice()).find((candidate) => candidate.textContent === name);
  if (found === undefined) throw new Error(`no ${name} button in the notice`);
  return found;
};

const isOutline = (element: HTMLElement): boolean => element.className.includes("border-input");

async function openTip(name: string): Promise<HTMLElement> {
  await userEvent.setup().hover(screen.getByRole("button", { name }));
  return await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-slot="info-tooltip-content"]');
    if (found === null) throw new Error(`the ${name} tip did not open`);
    return found;
  });
}

beforeEach(() => {
  chat = startChatOnScreen();
  useEnduragentStore.setState({ usage: { view: USAGE_ON, busy: false } });
  bridge = fakeBridge();
  record = vi.fn<UsageEventRecorder["record"]>();
  stop = startFreeCoach(useEnduragentStore, bridge, { record });
});

afterEach(() => {
  stop();
  chat.close();
  vi.restoreAllMocks();
  resetOnboardingStore();
  useEnduragentStore.setState({
    activeView: "chat",
    usage: USAGE_SURFACE_START,
    freeCoachFlows: FREE_COACH_FLOWS_START,
    freeCoachOwnAiRequested: false,
    coachAiChooserRequested: false,
  });
});

describe("Free Coach credit notices (B4-01, B4-02, B4-03, B4-08)", () => {
  it("shows no credit notice with more than 10 credits left (US2.2, B7)", async () => {
    await showNotice({ freeCoach: feed({ state: "connected", credits: 42 }) });
    expect(notice()).toBeNull();
  });

  it("shows the low notice with Buy credits and the ⓘ About free credits at 8 (US2.3, B4-01)", async () => {
    await showNotice({ freeCoach: feed({ state: "low", credits: 8 }) });
    expect(notice()).toHaveAttribute("role", "status");
    expect(notice()).toHaveTextContent("8 free credits left.");
    expect(labels(notice())).toEqual(["Buy credits"]);
    expect(isOutline(button("Buy credits"))).toBe(true);
    const tip = await openTip("About free credits");
    expect(tip.textContent).toBe(
      "Each coach reply uses some credits, and longer conversations use more.",
    );
    expect(tip).toHaveAttribute("aria-label", "About free credits");
  });

  it("keeps the bold title on a notice ⓘ from before Free Coach", async () => {
    useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    await showNotice({
      waiting: WAITING,
      sending: { kind: "ai-refused", failure: "auth", provider: "anthropic" } as Refused,
    });
    const tip = await openTip("Claude plans and API keys");
    expect(tip.querySelector("b")).toHaveTextContent("Claude plans and API keys");
  });

  it("at 0 says the credits are used up, with Buy credits (outline) and Choose another AI (ghost) (US4.1, B4-02)", async () => {
    await showNotice({
      waiting: WAITING,
      sending: held("billing"),
      freeCoach: feed({ state: "out-of-credits", credits: 0 }),
    });
    expect(notice()).toHaveAttribute("role", "alert");
    expect(notice()).toHaveTextContent(USED_UP);
    expect(labels(notice())).toEqual(["Buy credits", "Choose another AI"]);
    expect(isOutline(button("Buy credits"))).toBe(true);
    expect(isOutline(button("Choose another AI"))).toBe(false);
  });

  it.each([
    {
      row: "noCredits at sign-in, no key stored (B4-08)",
      values: {
        waiting: WAITING,
        sending: { kind: "no-ai" } as const,
        freeCoach: feed({ state: "out-of-credits", credits: 0, keyStored: false }),
      },
      text: USED_UP,
    },
    {
      row: "a confirmed 402 at 1 credit (B4-03, CL-017)",
      values: {
        waiting: WAITING,
        sending: held("billing"),
        freeCoach: feed({ state: "out-of-credits", credits: 1 }),
      },
      text: NOT_ENOUGH,
    },
    {
      row: "a thin rotated answer at 2 credits (CL-005, CL-017)",
      values: { sending: READY, freeCoach: feed({ state: "out-of-credits", credits: 2 }) },
      text: NOT_ENOUGH,
    },
    {
      row: "a large-prompt 402 that confirmed out at 5 credits (P3-8)",
      values: { sending: READY, freeCoach: feed({ state: "out-of-credits", credits: 5 }) },
      text: NOT_ENOUGH,
    },
  ])("$row: says $text", async ({ values, text }) => {
    await showNotice(values);
    expect(notice()).toHaveTextContent(text);
    expect(labels(notice())).toEqual(["Buy credits", "Choose another AI"]);
  });

  it("out of credits with 2 credits left shows only the out-of-credits notice, never the low one (CL-004)", async () => {
    await showNotice({ freeCoach: feed({ state: "out-of-credits", credits: 2 }) });
    expect(document.querySelectorAll("[data-chat-notice]")).toHaveLength(1);
    expect(notice()).toHaveTextContent(NOT_ENOUGH);
    expect(notice()).not.toHaveTextContent("free credits left.");
  });
});

describe("signed in on another device (B4-04, B4-09, B2-08, B2-09)", () => {
  const otherDevice = {
    waiting: WAITING,
    sending: held("auth"),
    freeCoach: feed({ state: "other-device", credits: 32 }),
  } as const;

  it("has Sign in again (outline) and the ⓘ Why Free Coach stopped on this Mac (US3.2, FR-017)", async () => {
    const user = userEvent.setup();
    await showNotice(otherDevice);
    expect(notice()).toHaveTextContent(OTHER_DEVICE);
    expect(labels(notice())).toEqual(["Sign in again"]);
    expect(isOutline(button("Sign in again"))).toBe(true);
    const tip = await openTip("Why Free Coach stopped on this Mac");
    expect(tip.textContent).toBe(
      "Free Coach runs on one computer at a time, so signing in again moves your credits here.",
    );
    await user.click(button("Sign in again"));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(1);
  });

  it("shows the notice from the feed alone, with no waiting message", async () => {
    await showNotice({ sending: READY, freeCoach: feed({ state: "other-device", credits: 32 }) });
    expect(notice()).toHaveTextContent(OTHER_DEVICE);
  });

  it("disables Sign in again while a delete's Google step runs (B4-09, CL-016)", async () => {
    await showNotice({
      ...otherDevice,
      freeCoach: feed({ state: "deleting", credits: 32, erase: { phase: "google-for-erase" } }),
    });
    expect(notice()).toHaveTextContent(OTHER_DEVICE);
    expect(button("Sign in again")).toBeDisabled();
  });

  it.each(["delete", "sign-out"] as const)(
    "disables Sign in again while this window's %s runs (CL-007)",
    async (running) => {
      await showNotice(otherDevice);
      act(() =>
        useEnduragentStore.setState({
          freeCoachFlows: { ...useEnduragentStore.getState().freeCoachFlows, running },
        }),
      );
      expect(button("Sign in again")).toBeDisabled();
    },
  );

  it("keeps the notice up while the sign-in it started waits, with Cancel sign-in and the reopen link (B2-09)", async () => {
    const user = userEvent.setup();
    await showNotice({
      ...otherDevice,
      freeCoach: feed({
        state: "signing-in",
        credits: 32,
        signIn: { phase: "waiting-for-browser" },
      }),
    });
    expect(notice()).toHaveTextContent(OTHER_DEVICE);
    expect(notice()?.querySelector('[data-sign-in-phase="waiting-for-browser"]')).toHaveTextContent(
      "Waiting for browser…",
    );
    expect(labels(notice())).toEqual(["Cancel sign-in", "Open the sign-in page again"]);
    await user.click(button("Cancel sign-in"));
    expect(bridge.freeCoachCancel).toHaveBeenCalledTimes(1);
    await user.click(button("Open the sign-in page again"));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(1);
  });

  it("shows the wait as soon as Sign in again is pressed, before the feed says so", async () => {
    const user = userEvent.setup();
    await showNotice(otherDevice);
    await user.click(button("Sign in again"));
    expect(notice()?.querySelector('[data-sign-in-phase="waiting-for-browser"]')).not.toBeNull();
    expect(labels(notice())).toEqual(["Cancel sign-in", "Open the sign-in page again"]);
  });

  it.each([
    {
      reason: "rate-limited",
      lines: ["Sign-in was not finished.", "Too many sign-ins, so try again later."],
      again: "Try again",
    },
    {
      reason: "unavailable",
      lines: ["Sign-in was not finished.", "Free Coach can’t be reached, so try again later."],
      again: "Try again",
    },
    {
      reason: "not-finished",
      lines: ["Sign-in was not finished in the browser. Try again when you are ready."],
      again: "Sign in again",
    },
    {
      reason: "failed",
      lines: ["Google sign-in didn’t work, and nothing was saved."],
      again: "Sign in again",
    },
  ] as const)(
    "after a sign-in that ends $reason, keeps the state, says why and offers $again (B2-08, FR-016a)",
    async ({ reason, lines, again }) => {
      await showNotice({
        ...otherDevice,
        freeCoach: feed({
          state: "other-device",
          credits: 32,
          lastFailure: { kind: "sign-in", reason },
        }),
      });
      expect(notice()).toHaveTextContent(OTHER_DEVICE);
      expect(labels(notice())).toEqual([again]);
      const result = notice()?.querySelector("[data-sign-in-result]");
      expect([...(result?.children ?? [])].map((line) => line.textContent)).toEqual(lines);
      await userEvent.setup().click(button(again));
      expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(1);
    },
  );

  it("after a sign-in that the key folder stopped, names the folder and how to fix it", async () => {
    await showNotice({
      ...otherDevice,
      freeCoach: feed({
        state: "other-device",
        credits: 32,
        lastFailure: { kind: "sign-in", reason: "not-saved", refusal: "key-folder-unusable" },
      }),
    });
    const result = notice()?.querySelector("[data-sign-in-result]");
    expect([...(result?.children ?? [])].map((line) => line.textContent)).toEqual([
      "Google sign-in worked, but this Mac couldn’t save your Free Coach sign-in.",
      "Enduragent can’t use its key folder credentials-v1.",
    ]);
    expect((await openTip("How to fix the key folder")).textContent).toBe(
      [
        "How to fix the key folder",
        "Rename that folder and restart Enduragent. If keys are missing after that, add them again.",
      ].join(""),
    );
  });

  it("after a sign-in with no credits, keeps Sign in again and puts the line with Buy credits (focused) and Choose another AI under it (B2-25)", async () => {
    const line = "This Google account doesn’t have enough free credits for a reply.";
    await showNotice({
      ...otherDevice,
      freeCoach: feed({
        state: "signing-in",
        credits: 32,
        signIn: { phase: "waiting-for-browser" },
      }),
    });
    await act(() =>
      chat.show(
        chatState({
          ...otherDevice,
          freeCoach: feed({
            state: "other-device",
            credits: 32,
            lastFailure: { kind: "no-credits" },
          }),
        }),
      ),
    );
    expect(notice()).toHaveTextContent(OTHER_DEVICE);
    expect(labels(notice())).toEqual(["Sign in again", "Buy credits", "Choose another AI"]);
    const result = notice()?.querySelector<HTMLElement>('[data-sign-in-result="no-credits"]');
    expect(result).toHaveTextContent(line);
    expect(result).toHaveClass("text-ink-2");
    expect(result?.querySelectorAll('[role="alert"], [role="status"], [aria-live]')).toHaveLength(
      0,
    );
    expect(notice()?.querySelectorAll('[role="alert"], [role="status"]')).toHaveLength(0);
    expect(screen.getAllByText(line)).toHaveLength(1);
    await waitFor(() => expect(button("Buy credits")).toHaveFocus());
    expect(isOutline(button("Buy credits"))).toBe(true);
    await userEvent.setup().click(button("Buy credits"));
    expect(useEnduragentStore.getState().freeCoachFlows.buyCredits).toBe("exhausted_card");
    expect(notice()).toHaveTextContent(BUY_MESSAGE);
  });
});

describe("Free Coach unavailable (B4-05, FR-024, FR-048)", () => {
  it("a failed reply has Retry, Discard and Choose another AI (US4.6)", async () => {
    const user = userEvent.setup();
    await showNotice({
      stopped: { turnId: "t1", messages: [], text: "", reason: "free-coach-unavailable" },
      freeCoach: feed({ state: "connected", credits: 30 }),
    });
    expect(notice()).toHaveTextContent(UNAVAILABLE);
    expect(labels(notice())).toEqual(["Retry", "Discard", "Choose another AI"]);
    expect(isOutline(button("Retry"))).toBe(true);
    expect(isOutline(button("Discard"))).toBe(false);
    expect(isOutline(button("Choose another AI"))).toBe(false);
    await user.click(button("Retry"));
    expect(chat.coach.actions).toContainEqual({ kind: "retry", turnId: "t1" });
  });

  it("a Free Coach model hold shows nothing while the new model is applied (P1-1)", async () => {
    await showNotice({
      waiting: WAITING,
      sending: held("model"),
      freeCoach: feed({ state: "connected", credits: 30, modelUpdate: "applying" }),
    });
    expect(notice()).toBeNull();
  });

  it.each([
    { row: "the apply failed", freeCoach: feed({ state: "connected", modelUpdate: "failed" }) },
    { row: "a restart left the hold", freeCoach: feed({ state: "connected" }) },
    { row: "no Free Coach feed yet", freeCoach: undefined },
  ])(
    "a Free Coach model hold after $row says Free Coach is unavailable, never Pick another model (P1-1)",
    async ({ freeCoach }) => {
      const user = userEvent.setup();
      await showNotice({ waiting: WAITING, sending: held("model"), freeCoach });
      expect(notice()).toHaveTextContent(UNAVAILABLE);
      expect(notice()).not.toHaveTextContent("The chosen model isn’t available.");
      expect(labels(notice())).toEqual(["Retry", "Discard", "Choose another AI"]);
      const rechecks = () =>
        chat.coach.actions.filter((action) => action.kind === "recheck-ai").length;
      const before = rechecks();
      await user.click(button("Retry"));
      expect(rechecks()).toBe(before + 1);
      await user.click(button("Discard"));
      await waitFor(() =>
        expect(chat.coach.actions).toContainEqual({ kind: "remove", submissionId: "m1" }),
      );
    },
  );
});

describe("what a Free Coach notice never shows (FR-044, P1-3)", () => {
  const freeCoachNotices = [
    { sending: held("billing"), freeCoach: feed({ state: "out-of-credits", credits: 0 }) },
    { sending: held("auth"), freeCoach: feed({ state: "other-device", credits: 3 }) },
    { sending: held("model"), freeCoach: feed({ state: "connected", credits: 30 }) },
    { sending: READY, freeCoach: feed({ state: "low", credits: 4 }) },
  ];

  it.each(freeCoachNotices)(
    "never offers Add credits, the free model or OpenRouter ($freeCoach.state)",
    async (values) => {
      await showNotice({ waiting: WAITING, ...values });
      expect(notice()).not.toBeNull();
      const text = notice()?.textContent ?? "";
      for (const banned of ["Add credits", "free model", "OpenRouter", "Edit key"]) {
        expect(text).not.toContain(banned);
      }
    },
  );

  it.each([
    feed({ state: "out-of-credits", credits: 0, selected: false }),
    feed({ state: "other-device", credits: 3, selected: false }),
    feed({ state: "low", credits: 4, selected: false }),
  ])(
    "shows no Free Coach notice from a stale $state feed after a switch to another lane (P1-3)",
    async (freeCoach) => {
      await showNotice({ sending: READY, freeCoach });
      expect(notice()).toBeNull();
    },
  );

  it("shows another lane's key notice as today, also next to a stale Free Coach feed", async () => {
    await showNotice({
      waiting: WAITING,
      sending: { kind: "ai-refused", failure: "auth", provider: "anthropic" },
      freeCoach: feed({ state: "out-of-credits", credits: 0, selected: false }),
    });
    expect(notice()).toHaveTextContent("Anthropic didn’t accept this key.");
    expect(labels(notice())).toEqual(["Sign in free with OpenRouter", "Edit key"]);
  });

  it("with no Free Coach feed (no client ID), today's notices show unchanged", async () => {
    await showNotice({
      waiting: WAITING,
      sending: { kind: "ai-refused", failure: "billing", provider: "openrouter" },
    });
    expect(notice()).toHaveTextContent("This OpenRouter key has no credits.");
    expect(labels(notice())).toEqual(["Add credits"]);
  });
});

describe("Buy credits and Choose another AI in a notice (FR-050 to FR-053, US6.2, US6.4)", () => {
  it.each([
    {
      placement: "low_credits_notice",
      values: { sending: READY, freeCoach: feed({ state: "low", credits: 8 }) },
      text: "8 free credits left.",
    },
    {
      placement: "exhausted_card",
      values: {
        sending: held("billing"),
        freeCoach: feed({ state: "out-of-credits", credits: 0 }),
      },
      text: USED_UP,
    },
    {
      placement: "exhausted_card",
      values: {
        sending: held("billing"),
        freeCoach: feed({ state: "out-of-credits", credits: 2 }),
      },
      text: NOT_ENOUGH,
    },
  ] as const)(
    "Buy credits sends placement $placement, shows the message in the notice place, and Dismiss brings back “$text”",
    async ({ placement, values, text }) => {
      const user = userEvent.setup();
      await showNotice({ waiting: WAITING, ...values });
      await user.click(button("Buy credits"));
      expect(record).toHaveBeenCalledWith({
        name: "buy_credits_clicked",
        properties: { placement },
      });
      expect(document.querySelectorAll("[data-chat-notice]")).toHaveLength(1);
      expect(notice()).toHaveAttribute("data-chat-notice", "buy-credits");
      expect(notice()).toHaveTextContent(BUY_MESSAGE);
      expect(labels(notice())).toEqual(["Choose another AI", "Dismiss"]);
      await user.click(button("Dismiss"));
      expect(notice()).not.toHaveAttribute("data-chat-notice", "buy-credits");
      expect(notice()).toHaveTextContent(text);
      expect(labels(notice())).toContain("Buy credits");
    },
  );

  it.each([
    {
      row: "out of credits",
      values: {
        sending: held("billing"),
        freeCoach: feed({ state: "out-of-credits", credits: 0 }),
      },
    },
    {
      row: "a failed reply",
      values: {
        stopped: { turnId: "t1", messages: [], text: "", reason: "free-coach-unavailable" },
        freeCoach: feed({ state: "connected", credits: 30 }),
      },
    },
    {
      row: "a model hold",
      values: { sending: held("model"), freeCoach: feed({ state: "connected", credits: 30 }) },
    },
  ] satisfies { row: string; values: Partial<ChatState> }[])(
    "Choose another AI in the $row notice asks for Or use your own AI (FR-053)",
    async ({ values }) => {
      const user = userEvent.setup();
      await showNotice({ waiting: WAITING, ...values });
      expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(false);
      await user.click(button("Choose another AI"));
      expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
      expect(bridge.freeCoachSignIn).not.toHaveBeenCalled();
    },
  );

  it("Choose another AI opens the AI picker in the conversation on Or use your own AI (B1-08)", async () => {
    const user = userEvent.setup();
    await act(() =>
      chat.show(
        chatState({
          waiting: WAITING,
          sending: held("billing"),
          freeCoach: feed({ state: "out-of-credits", credits: 0 }),
        }),
      ),
    );
    const onboarding = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    onboarding.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    onboarding.llmConfiguration.mockResolvedValue({
      ...TEST_LLM_CONFIGURATION,
      active: { provider: "enduragent-free", model: "example/model-a", kind: "listed" },
    });
    onboarding.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
    const wizard = mountWizard({ bridge: onboarding, placement: "coach" });
    wizard.rendered.rerender(<ChatView />);
    await wizard.open();
    await user.click(screen.getByRole("button", { name: "Choose another AI" }));
    const picker = document.querySelector<HTMLElement>(
      '[data-coach-card="ai-needed"] [data-setup-panel="ai-picker"]',
    );
    expect(picker).not.toBeNull();
    expect(within(picker as HTMLElement).getByText("Or use your own AI")).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement?.closest("[data-coach-ai-option]")).not.toBeNull(),
    );
    expect(notice()).toHaveTextContent(USED_UP);
    wizard.controller.dispose();
    resetOnboardingStore();
  });
});

describe("after Choose another AI", () => {
  it("closes the API key form as soon as the new AI starts the reply (US4.4)", async () => {
    const user = userEvent.setup();
    const out = chatState({
      waiting: WAITING,
      sending: held("billing"),
      freeCoach: feed({ state: "out-of-credits", credits: 0 }),
    });
    await act(() => chat.show(out));
    const onboarding = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    onboarding.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    onboarding.llmConfiguration.mockResolvedValue({
      ...TEST_LLM_CONFIGURATION,
      active: { provider: "enduragent-free", model: "example/model-a", kind: "listed" },
    });
    onboarding.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
    const wizard = mountWizard({ bridge: onboarding, placement: "coach" });
    wizard.rendered.rerender(<ChatView />);
    await wizard.open();
    await user.click(screen.getByRole("button", { name: "Choose another AI" }));
    const picker = document.querySelector<HTMLElement>(
      '[data-coach-card="ai-needed"] [data-setup-panel="ai-picker"]',
    );
    await user.click(
      within(picker as HTMLElement).getByRole("button", { name: "Use an API key instead" }),
    );
    const form = '[data-coach-card="ai-needed"] [data-setup-panel="api-key"]';
    expect(document.querySelector(form)).not.toBeNull();
    const [message] = WAITING;
    const reply = {
      turnId: "t-new",
      messages: [
        { messageId: "m1", text: message?.kind === "message" ? message.text : "", attachments: [] },
      ],
      text: "",
      activity: "thinking" as const,
      stopError: false,
    };
    await act(() =>
      chat.show({
        ...out,
        waiting: [],
        sending: READY,
        freeCoach: feed({ selected: false, state: "signed-out", keyStored: false }),
        reply,
      }),
    );
    expect(document.querySelector(form)).toBeNull();
    expect(document.querySelector('[data-coach-card="ai-needed"]')).toBeNull();
    wizard.controller.dispose();
    resetOnboardingStore();
  });
  it("keeps the AI choice open while the Free Coach that stays selected replies", async () => {
    const user = userEvent.setup();
    const low = chatState({ sending: READY, freeCoach: feed({ state: "low", credits: 8 }) });
    await act(() => chat.show(low));
    const onboarding = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    onboarding.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    onboarding.llmConfiguration.mockResolvedValue({
      ...TEST_LLM_CONFIGURATION,
      active: { provider: "enduragent-free", model: "example/model-a", kind: "listed" },
    });
    onboarding.claudeCliStatus.mockResolvedValue({ state: "absent-binary" });
    const wizard = mountWizard({ bridge: onboarding, placement: "coach" });
    wizard.rendered.rerender(<ChatView />);
    await wizard.open();
    await user.click(button("Buy credits"));
    await user.click(button("Choose another AI"));
    const picker = '[data-coach-card="ai-needed"] [data-setup-panel="ai-picker"]';
    expect(document.querySelector(picker)).not.toBeNull();
    const reply = {
      turnId: "t-free",
      messages: [{ messageId: "m2", text: "And tomorrow?", attachments: [] }],
      text: "",
      activity: "thinking" as const,
      stopError: false,
    };
    await act(() => chat.show({ ...low, reply }));
    expect(document.querySelector(picker)).not.toBeNull();
    wizard.controller.dispose();
    resetOnboardingStore();
  });
});

describe("where focus lands after a press in a notice (B2-09, B4-06, B4-07)", () => {
  const low = { sending: READY, freeCoach: feed({ state: "low", credits: 8 }) };

  it("Buy credits moves focus to Choose another AI, and Dismiss back to Buy credits", async () => {
    const user = userEvent.setup();
    await showNotice(low);
    await user.click(button("Buy credits"));
    expect(document.activeElement).toBe(button("Choose another AI"));
    await user.click(button("Dismiss"));
    expect(document.activeElement).toBe(button("Buy credits"));
  });

  it("Sign in again moves focus to Cancel sign-in", async () => {
    const user = userEvent.setup();
    await showNotice({
      waiting: WAITING,
      sending: held("auth"),
      freeCoach: feed({ state: "other-device", credits: 32 }),
    });
    await user.click(button("Sign in again"));
    expect(document.activeElement).toBe(button("Cancel sign-in"));
  });

  it("never takes focus from where the athlete is typing", async () => {
    await showNotice(low);
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();
    act(() => useEnduragentStore.getState().freeCoachActions?.buyCredits("low_credits_notice"));
    expect(notice()).toHaveAttribute("data-chat-notice", "buy-credits");
    expect(document.activeElement).toBe(composer);
    composer.remove();
  });
});
