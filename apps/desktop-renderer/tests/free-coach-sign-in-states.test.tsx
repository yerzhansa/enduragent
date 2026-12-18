import type { ChatState, FreeCoachView } from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBridge, FreeCoachSignInAnswer } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { useEnduragentStore } from "../src/state/store";
import { SetupCard } from "../src/ui/coach-chat/SetupCard";
import { FreeCoachChoice } from "../src/ui/free-coach/FreeCoachChoice";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import {
  laneMenu,
  mountWizard,
  openLaneMenu,
  panel,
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

const SIGNING_IN: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "signing-in",
  signIn: { phase: "waiting-for-browser" },
};

const DELETING: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "deleting",
  usedBefore: true,
  erase: { phase: "google-for-erase" },
};

const NO_CREDITS_KEPT: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  usedBefore: true,
  lastFailure: { kind: "no-credits" },
};

const PAUSED: FreeCoachView = { ...FREE_COACH_SIGNED_OUT, state: "paused" };

const failed = (reason: "not-finished" | "failed" | "rate-limited" | "unavailable") =>
  ({ ...FREE_COACH_SIGNED_OUT, lastFailure: { kind: "sign-in", reason } }) as const;

const notSaved = (refusal: "encryption-unavailable" | "storage-failed") =>
  ({
    ...FREE_COACH_SIGNED_OUT,
    lastFailure: { kind: "sign-in", reason: "not-saved", refusal },
  }) as const;
const NOT_SAVED = "Google sign-in worked, but this Mac couldn’t save your Free Coach sign-in.";
const KEYCHAIN =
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

function setFeed(feed: FreeCoachView, waiting = true): void {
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

function noAiBridge(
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

function keyBridge(provider: "openrouter" | "anthropic" = "openrouter"): TestBridge {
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

function shareUsage(): void {
  act(() => {
    useEnduragentStore.setState({
      usage: {
        view: { canSend: true, sharing: true, lock: null, checkInOffBy: null },
        busy: false,
      },
    });
  });
}

async function startFlows() {
  const fake = freeCoachBridge();
  const recorder = { record: vi.fn() };
  await act(async () => {
    stop = startFreeCoach(useEnduragentStore, fake.bridge, recorder);
  });
  return { ...fake, recorder };
}

async function mountReply(onboarding: TestBridge = noAiBridge(), feed = FREE_COACH_SIGNED_OUT) {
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

async function mountSettings(feed = FREE_COACH_SIGNED_OUT, bridge = keyBridge()) {
  setFeed(feed, false);
  const flows = await startFlows();
  act(() => useEnduragentStore.setState({ activeView: "settings" }));
  const wizard = mountWizard({ bridge, placement: "settings" });
  await wizard.open();
  return { ...flows, wizard };
}

function expectFocusOn(target: HTMLElement | null): void {
  expect(target).not.toBeNull();
  expect(target).toBeEnabled();
  expect(document.activeElement).toBe(target);
}

const trigger = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-setup-trigger="ai"]');

async function useLane(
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

const reply = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[data-coach-card="ai-needed"]');
  if (element === null) throw new Error("ai-needed card not found");
  return element;
};
const result = (): HTMLElement | null => document.querySelector("[data-free-coach-result]");
const google = (host: HTMLElement = document.body): HTMLElement =>
  within(host).getByRole("button", { name: "Continue with Google (Free Coach)" });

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

describe("the Free Coach sign-in in the reply (T083)", () => {
  it("waits on the Google spinner line, and Cancel goes back to the choice with no error (B2-01)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountReply();
    await user.click(google(reply()));
    setFeed(SIGNING_IN);

    expect(screen.getByRole("region", { name: "Signing in to Google" })).toBe(reply());
    expect(reply()).toHaveTextContent(
      "Finish signing in with Google in your browser to get my reply.",
    );
    expect(within(reply()).getByRole("status")).toHaveTextContent(/^Waiting for browser…$/u);
    expect(reply().querySelector('[data-google-wait="reply"]')).not.toBeNull();
    expect(reply().querySelector('[data-setup-panel="openrouter"]')).toBeNull();
    expect(reply()).not.toHaveTextContent("carries on by itself");

    await user.click(within(reply()).getByRole("button", { name: "Cancel sign-in" }));
    expect(bridge.freeCoachCancel).toHaveBeenCalledOnce();
    await answer({ status: "canceled" }, FREE_COACH_SIGNED_OUT);

    expect(screen.getByRole("region", { name: "Choose an AI to get a reply" })).toBe(reply());
    expect(result()).toBeNull();
    expect(google(reply())).toBeEnabled();
    wizard.controller.dispose();
  });

  it.each([
    [
      "not finished",
      "not-finished",
      ["Sign-in was not finished in the browser. Try again when you are ready."],
    ],
    ["failed", "failed", ["Google sign-in didn’t work, and nothing was saved."]],
    [
      "too many sign-ins",
      "rate-limited",
      ["Sign-in was not finished.", "Too many sign-ins, so try again later."],
    ],
    [
      "not reachable",
      "unavailable",
      ["Sign-in was not finished.", "Free Coach can’t be reached, so try again later."],
    ],
  ] as const)(
    "shows the %s line word for word with Try again (B2-03 to B2-06)",
    async (_, reason, lines) => {
      const user = userEvent.setup();
      const { bridge, answer, wizard } = await mountReply();
      await user.click(google(reply()));
      await answer({ status: reason }, failed(reason));

      const panelElement = panel("free-coach") as HTMLElement;
      expect(panelElement).not.toBeNull();
      const status = within(panelElement).getByRole("status");
      expect(status).toHaveTextContent(lines.join(""));
      expect(status.firstElementChild?.className).toContain("text-danger");
      const row = result() as HTMLElement;
      expect(row).toHaveClass("items-start");
      expect(row.firstElementChild).toHaveClass("leading-4");
      const tryAgain = within(panelElement).getByRole("button", { name: "Try again" });
      expect(tryAgain.className).toContain("bg-primary");
      await user.click(tryAgain);
      expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
      wizard.controller.dispose();
    },
  );

  it("closes the failure line with Cancel and keeps the choice", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountReply();
    await user.click(google(reply()));
    await answer({ status: "failed" }, failed("failed"));
    await user.click(
      within(panel("free-coach") as HTMLElement).getByRole("button", { name: "Cancel" }),
    );
    expect(panel("free-coach")).toBeNull();
    expectFocusOn(google(reply()));
    wizard.controller.dispose();
  });

  it("shows a failure inside an open picker with Try again", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountReply();
    await user.click(within(reply()).getByRole("button", { name: "More options" }));
    await user.click(google(panel("ai-picker") as HTMLElement));
    await answer({ status: "failed" }, failed("failed"));
    const row = result() as HTMLElement;
    expect(panel("ai-picker")?.contains(row)).toBe(true);
    expect(within(row).getByRole("status")).toHaveTextContent(
      "Google sign-in didn’t work, and nothing was saved.",
    );
    await user.click(within(row).getByRole("button", { name: "Try again" }));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("says a granted sign-in was not saved, with the Keychain line on a Mac, and Try again (B2-17)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountReply();
    await user.click(within(reply()).getByRole("button", { name: "More options" }));
    await user.click(google(panel("ai-picker") as HTMLElement));
    await answer({ status: "not-saved" }, notSaved("encryption-unavailable"));
    const row = result() as HTMLElement;
    expect(row.dataset.freeCoachResult).toBe("not-saved");
    const status = within(row).getByRole("status");
    expect(status).toHaveAttribute("aria-atomic", "true");
    expect(status).toHaveTextContent(`${NOT_SAVED}${KEYCHAIN}`);
    expect(row).not.toHaveTextContent("not finished");
    const tryAgain = within(row).getByRole("button", { name: "Try again" });
    expect(tryAgain).toHaveAccessibleDescription(`${NOT_SAVED} ${KEYCHAIN}`);
    for (const id of tryAgain.getAttribute("aria-describedby")?.split(" ") ?? []) {
      expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      expect(row.contains(document.getElementById(id))).toBe(true);
    }
    await waitFor(() => expectFocusOn(tryAgain));
    await user.keyboard("{Enter}");
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("opens Or use your own AI in the picker when free credits are paused (B2-07)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountReply();
    await user.click(google(reply()));
    await answer({ status: "paused" }, PAUSED);

    const picker = panel("ai-picker") as HTMLElement;
    expect(picker).not.toBeNull();
    const paused = result() as HTMLElement;
    expect(paused).toHaveTextContent("Free credits are paused this month.");
    expect(within(paused).getByRole("button", { name: "About paused free credits" })).toBeEnabled();
    expect(
      within(picker).queryByRole("button", { name: "Continue with Google (Free Coach)" }),
    ).toBeNull();
    expect(within(picker).getByText("Or use your own AI")).toBeInTheDocument();
    await waitFor(() => expect(within(picker).getAllByRole("radio")[0]).toHaveFocus());
    await user.click(within(paused).getByRole("button", { name: "Try again" }));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("shows the no-credits result in the AI picker and keeps the selected lane (B2-14, CL-009)", async () => {
    const user = userEvent.setup();
    const { answer, recorder, wizard } = await mountReply(noAiBridge("openrouter"));
    shareUsage();
    await user.click(google(reply()));
    await answer({ status: "noCreditsKept" }, NO_CREDITS_KEPT);

    const picker = panel("ai-picker") as HTMLElement;
    const kept = result() as HTMLElement;
    expect(within(kept).getByRole("status")).toHaveTextContent(
      "This Google account doesn’t have enough free credits for a reply, so OpenRouter stays selected.",
    );
    const buy = within(kept).getByRole("button", { name: "Buy credits" });
    expect(buy.className).toContain("border-input");
    await waitFor(() => expect(buy).toHaveFocus());
    expect(within(kept).getByRole("button", { name: "Choose another AI" }).className).not.toContain(
      "border-input",
    );

    await user.click(buy);
    expect(useEnduragentStore.getState().freeCoachFlows.buyCredits).toBe("exhausted_card");
    expect(recorder.record).toHaveBeenCalledWith({
      name: "buy_credits_clicked",
      properties: { placement: "exhausted_card" },
    });
    expect(result()).toHaveTextContent(
      "Credit packs aren’t ready yet, so connect your own AI to keep coaching.",
    );
    expect(result()?.querySelector("a")).toBeNull();
    await user.click(within(result() as HTMLElement).getByRole("button", { name: "Dismiss" }));
    expect(result()).toHaveTextContent("OpenRouter stays selected.");

    await user.click(
      within(result() as HTMLElement).getByRole("button", { name: "Choose another AI" }),
    );
    expect(within(picker).getAllByRole("radio")[0]).toHaveFocus();
    expect(useEnduragentStore.getState().onboarding.configuration?.active?.provider).toBe(
      "openrouter",
    );
    expect(recorder.record).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "provider_connected" }),
    );
    wizard.controller.dispose();
  });
});

describe("a second click and a running delete (T083)", () => {
  it("brings the waiting sign-in to the front on a second click (EC-02)", async () => {
    const user = userEvent.setup();
    setFeed(SIGNING_IN);
    const { bridge } = await startFlows();
    renderLocalized(<FreeCoachChoice lead disabled={false} />);
    await user.click(google());
    expect(bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    expect(useEnduragentStore.getState().freeCoachFlows.running).toBeNull();
  });

  it("disables every Continue with Google while a delete's Google step runs (CL-016)", async () => {
    const user = userEvent.setup();
    const { bridge, wizard } = await mountReply(noAiBridge(), DELETING);
    expect(google(reply())).toBeDisabled();
    await user.click(google(reply()));
    expect(bridge.freeCoachSignIn).not.toHaveBeenCalled();
    wizard.controller.dispose();
  });
});

describe("the Free Coach sign-in from the Settings Change menu (T083)", () => {
  async function pickFreeCoach(user: ReturnType<typeof userEvent.setup>) {
    await openLaneMenu(user);
    const item = document.querySelector<HTMLElement>('[data-lane="free-coach"]');
    await user.click(item as HTMLElement);
  }

  it("shows paused in place with Dismiss, opens nothing and keeps the lane (B2-12, CL-012)", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    await answer({ status: "paused" }, PAUSED);

    const paused = result() as HTMLElement;
    expect(within(paused).getByRole("status")).toHaveTextContent(
      "Free credits are paused this month.",
    );
    const dismiss = within(paused).getByRole("button", { name: "Dismiss" });
    await waitFor(() => expect(dismiss).toHaveFocus());
    await user.hover(within(paused).getByRole("button", { name: "About paused free credits" }));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="info-tooltip-content"]')?.textContent).toBe(
        "Free Coach still works for accounts that have credits, and new accounts can try again later.",
      ),
    );
    expect(laneMenu()).toBeNull();
    expect(panel("ai-picker")).toBeNull();
    expect(document.querySelector('[data-setup-row="ai"]')).toHaveTextContent("OpenRouter");
    await user.click(dismiss);
    expect(result()).toBeNull();
    expectFocusOn(trigger());
    wizard.controller.dispose();
  });

  it("shows the failure under the row with Try again (B2-11)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    await answer({ status: "failed" }, failed("failed"));
    const failure = panel("free-coach") as HTMLElement;
    expect(failure).toHaveTextContent("Google sign-in didn’t work, and nothing was saved.");
    const row = result() as HTMLElement;
    expect(row).toHaveClass("items-center");
    expect(row.firstElementChild).toHaveClass("leading-normal");
    await user.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("says the sign-in was not saved under the row, with no Keychain line for another refusal (B2-16)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    await answer({ status: "not-saved" }, notSaved("storage-failed"));
    const failure = panel("free-coach") as HTMLElement;
    expect(failure).toHaveTextContent(NOT_SAVED);
    expect(failure).not.toHaveTextContent(KEYCHAIN);
    await user.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("puts focus back on Change after Cancel on the failure (B2-11)", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    await answer({ status: "failed" }, failed("failed"));
    await user.click(
      within(panel("free-coach") as HTMLElement).getByRole("button", { name: "Cancel" }),
    );
    expect(panel("free-coach")).toBeNull();
    expectFocusOn(trigger());
    wizard.controller.dispose();
  });

  it("moves focus to Cancel sign-in while waiting, and back to Change after it (B2-10)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    setFeed(SIGNING_IN, false);
    const cancel = within(panel("free-coach") as HTMLElement).getByRole("button", {
      name: "Cancel sign-in",
    });
    await waitFor(() => expectFocusOn(cancel));
    await user.click(cancel);
    expect(bridge.freeCoachCancel).toHaveBeenCalledOnce();
    await answer({ status: "canceled" }, FREE_COACH_SIGNED_OUT);
    expect(panel("free-coach")).toBeNull();
    await waitFor(() => expectFocusOn(trigger()));
    wizard.controller.dispose();
  });

  it("lands on Cancel sign-in when a disabled Change cannot take focus, as in Chromium (B2-10)", async () => {
    const focus = HTMLElement.prototype.focus;
    const chromiumFocus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if ((this as HTMLButtonElement).disabled === true) return;
      focus.call(this, options);
    });
    try {
      const user = userEvent.setup();
      const { wizard } = await mountSettings();
      await pickFreeCoach(user);
      setFeed(SIGNING_IN, false);
      const cancel = within(panel("free-coach") as HTMLElement).getByRole("button", {
        name: "Cancel sign-in",
      });
      await waitFor(() => expectFocusOn(cancel));
      wizard.controller.dispose();
    } finally {
      chromiumFocus.mockRestore();
    }
  });

  it("disables Try again on a shown result while a delete's Google step runs (CL-016)", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    await answer({ status: "failed" }, failed("failed"));
    setFeed({ ...failed("failed"), erase: { phase: "google-for-erase" } }, false);
    await waitFor(() =>
      expect(
        within(panel("free-coach") as HTMLElement).getByRole("button", { name: "Try again" }),
      ).toBeDisabled(),
    );
    wizard.controller.dispose();
  });

  it("names the API key lane the row shows, never the key's brand (CL-009)", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountSettings(FREE_COACH_SIGNED_OUT, keyBridge("anthropic"));
    expect(document.querySelector("[data-setup-row-title]")).toHaveTextContent("API key");
    await pickFreeCoach(user);
    await answer({ status: "noCreditsKept" }, NO_CREDITS_KEPT);
    expect(within(result() as HTMLElement).getByRole("status")).toHaveTextContent(
      "This Google account doesn’t have enough free credits for a reply, so API key stays selected.",
    );
    wizard.controller.dispose();
  });

  it("shows the no-credits result under the row, then Choose another AI opens the menu on own AI (B2-13, B2-15)", async () => {
    const user = userEvent.setup();
    const { answer, recorder, wizard } = await mountSettings();
    shareUsage();
    await pickFreeCoach(user);
    await answer({ status: "noCreditsKept" }, NO_CREDITS_KEPT);

    const kept = result() as HTMLElement;
    expect(within(kept).getByRole("status")).toHaveTextContent(
      "This Google account doesn’t have enough free credits for a reply, so OpenRouter stays selected.",
    );
    await user.click(within(kept).getByRole("button", { name: "Buy credits" }));
    expect(useEnduragentStore.getState().freeCoachFlows.buyCredits).toBe("settings");
    expect(recorder.record).toHaveBeenCalledWith({
      name: "buy_credits_clicked",
      properties: { placement: "settings" },
    });
    expect(result()).toHaveTextContent(
      "Credit packs aren’t ready yet, so connect your own AI to keep coaching.",
    );
    await user.click(within(result() as HTMLElement).getByRole("button", { name: "Dismiss" }));

    await user.click(
      within(result() as HTMLElement).getByRole("button", { name: "Choose another AI" }),
    );
    expect(result()).toBeNull();
    await waitFor(() => expect(laneMenu()).not.toBeNull());
    await waitFor(() => expect(document.querySelector('[data-lane="openai-codex"]')).toHaveFocus());
    const freeCoach = document.querySelector<HTMLElement>('[data-lane="free-coach"]');
    expect(freeCoach).toHaveTextContent("50 free credits included");
    expect(document.querySelector('[data-setup-row="ai"]')).toHaveTextContent("OpenRouter");
    wizard.controller.dispose();
  });
});

describe("Choose another AI from a Free Coach notice in Chat (B1-08)", () => {
  const OUT_NO_KEY: FreeCoachView = {
    ...FREE_COACH_SIGNED_OUT,
    state: "out-of-credits",
    selected: true,
    credits: 0,
    usedBefore: true,
  };

  it("opens the picker in the conversation on the first own lane, then consumes the request", async () => {
    const user = userEvent.setup();
    const { wizard } = await mountReply(noAiBridge(), OUT_NO_KEY);
    expect(document.querySelector('[data-coach-card="ai-needed"]')).toBeNull();

    act(() => useEnduragentStore.getState().freeCoachActions?.chooseAnotherAi());

    const picker = await waitFor(() => panel("ai-picker") as HTMLElement);
    expect(picker).not.toBeNull();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(false);
    await waitFor(() =>
      expect(picker.querySelector("[data-coach-ai-option]")).toHaveAttribute(
        "data-coach-ai-option",
        "claude-cli",
      ),
    );
    const freeCoach = google(picker);
    expect(freeCoach.className).toContain("border-input");
    expect(within(picker).queryByText("50 free credits included")).toBeNull();
    await waitFor(() => expect(within(picker).getAllByRole("radio")[0]).toHaveFocus());
    const selected = picker.querySelector<HTMLElement>("[data-coach-ai-option][data-selected]");
    const action = within(selected as HTMLElement)
      .getAllByRole("button")
      .find((entry) => entry.dataset.slot !== "info-tooltip-trigger");
    expect(action?.className).toContain("bg-primary");

    await user.click(within(picker).getByRole("button", { name: "Cancel" }));
    expect(document.querySelector('[data-coach-card="ai-needed"]')).toBeNull();
    wizard.controller.dispose();
  });

  it("shows a ChatGPT failure after Choose another AI as today's quick choice does (US4.4, US9.3)", async () => {
    const user = userEvent.setup();
    const { wizard } = await mountReply(noAiBridge(null, "timed-out"), OUT_NO_KEY);
    act(() => useEnduragentStore.getState().freeCoachActions?.chooseAnotherAi());
    const picker = await waitFor(() => panel("ai-picker") as HTMLElement);
    await useLane(user, picker, "openai-codex");
    await waitFor(() =>
      expect(reply()).toHaveTextContent("ChatGPT sign-in timed out. Retry when you are ready."),
    );
    expect(panel("ai-picker")).toBeNull();
    expect(within(reply()).getByRole("button", { name: "Sign in with ChatGPT" })).toBeEnabled();
    wizard.controller.dispose();
  });

  it("shows an OpenRouter failure after Choose another AI as today's quick choice does (US4.4, US9.2)", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.openRouterSignIn.mockImplementation(async ({ operationId }) => ({
      status: "refused",
      operationId,
      reason: "unreachable",
    }));
    const { wizard } = await mountReply(bridge, OUT_NO_KEY);
    act(() => useEnduragentStore.getState().freeCoachActions?.chooseAnotherAi());
    const picker = await waitFor(() => panel("ai-picker") as HTMLElement);
    await useLane(user, picker, "openrouter");
    const failure = await waitFor(() => panel("openrouter") as HTMLElement);
    expect(failure).toHaveTextContent(
      "OpenRouter did not answer, so nothing was saved. Try again in a minute.",
    );
    expect(within(failure).getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(panel("ai-picker")).toBeNull();
    wizard.controller.dispose();
  });

  it("shows a ChatGPT failure from the paused picker (B2-07, US9.3)", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountReply(noAiBridge(null, "timed-out"));
    await user.click(google(reply()));
    await answer({ status: "paused" }, PAUSED);
    await useLane(user, panel("ai-picker") as HTMLElement, "openai-codex");
    await waitFor(() =>
      expect(reply()).toHaveTextContent("ChatGPT sign-in timed out. Retry when you are ready."),
    );
    wizard.controller.dispose();
  });

  it("leaves a Settings request to the Change menu", async () => {
    const { wizard } = await mountReply(noAiBridge(), OUT_NO_KEY);
    act(() => {
      useEnduragentStore.setState({ activeView: "settings" });
      useEnduragentStore.getState().requestFreeCoachOwnAi();
    });
    expect(panel("ai-picker")).toBeNull();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
    wizard.controller.dispose();
  });
});

describe("Sign in again from the Settings Free Coach row", () => {
  const OTHER_DEVICE: FreeCoachView = {
    ...FREE_COACH_SIGNED_OUT,
    state: "other-device",
    selected: true,
    keyStored: true,
    credits: 12,
    usedBefore: true,
  };

  function freeCoachSelected(): TestBridge {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.llmConfiguration.mockResolvedValue({
      ...TEST_LLM_CONFIGURATION,
      active: { provider: "enduragent-free", model: "example/model-a", kind: "listed" },
    });
    return bridge;
  }

  async function mountFreeCoachRow() {
    setFeed(OTHER_DEVICE, false);
    const flows = await startFlows();
    act(() => useEnduragentStore.setState({ activeView: "settings" }));
    const wizard = mountWizard({ bridge: freeCoachSelected(), placement: "settings" });
    await wizard.open();
    act(() => useEnduragentStore.getState().freeCoachActions?.signIn());
    setFeed(
      { ...OTHER_DEVICE, state: "signing-in", signIn: { phase: "waiting-for-browser" } },
      false,
    );
    return { ...flows, wizard };
  }

  it("leaves the wait to the row and shows the result under it (B3-09)", async () => {
    const { answer, wizard } = await mountFreeCoachRow();
    const waits = document.querySelectorAll('[data-setup-panel="free-coach"]');
    expect(waits).toHaveLength(1);
    expect(waits[0]?.previousElementSibling).toHaveAttribute("data-provider", "enduragent-free");
    await answer(
      { status: "rate-limited" },
      { ...OTHER_DEVICE, lastFailure: { kind: "sign-in", reason: "rate-limited" } },
    );
    const failure = panel("free-coach") as HTMLElement;
    expect(within(failure).getByRole("status")).toHaveTextContent("Sign-in was not finished.");
    expect(failure).toHaveTextContent("Too many sign-ins, so try again later.");
    expect(within(failure).getByRole("button", { name: "Try again" })).toBeEnabled();
    wizard.controller.dispose();
  });

  it("shows paused under the row with Dismiss", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountFreeCoachRow();
    await answer({ status: "paused" }, { ...OTHER_DEVICE, state: "paused" });
    const paused = result() as HTMLElement;
    expect(within(paused).getByRole("status")).toHaveTextContent(
      "Free credits are paused this month.",
    );
    await user.click(within(paused).getByRole("button", { name: "Dismiss" }));
    expect(result()).toBeNull();
    wizard.controller.dispose();
  });
});
