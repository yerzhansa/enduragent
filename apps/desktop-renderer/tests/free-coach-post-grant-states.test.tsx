import type { FreeCoachView } from "@enduragent/coach-contract";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { useEnduragentStore } from "../src/state/store";
import { freeCoachSignInButton, freeCoachSignInResult } from "../src/ui/coach-chat/notice-view";
import {
  expectFocusOn,
  google,
  keyBridge,
  mountReply,
  mountSettings,
  NO_CREDITS_KEPT,
  noAiBridge,
  reply,
  result,
  setFeed,
  startFlows,
  useSignInScreen,
} from "./free-coach-sign-in-harness";
import {
  mountWizard,
  openLaneMenu,
  panel,
  TEST_LLM_CONFIGURATION,
  testBridge,
} from "./onboarding-harness";

useSignInScreen();

const NOT_SWITCHED = "Google sign-in worked, but Free Coach couldn’t start.";
const NO_CREDITS = "This Google account doesn’t have enough free credits for a reply.";
const NOT_SWITCHED_FEED: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  lastFailure: { kind: "sign-in", reason: "not-switched" },
};

const OTHER_DEVICE: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "other-device",
  selected: true,
  keyStored: true,
  credits: 12,
  usedBefore: true,
};

function freeCoachActiveBridge() {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  bridge.llmConfiguration.mockResolvedValue({
    ...TEST_LLM_CONFIGURATION,
    active: { provider: "enduragent-free", model: "synthetic/free-model-a", kind: "listed" },
  });
  return bridge;
}

async function pickFreeCoach(user: ReturnType<typeof userEvent.setup>) {
  await openLaneMenu(user);
  await user.click(document.querySelector<HTMLElement>('[data-lane="free-coach"]') as HTMLElement);
}

function expectOneStatus(row: HTMLElement, text: string): HTMLElement {
  const statuses = within(row).getAllByRole("status");
  expect(statuses).toHaveLength(1);
  expect(statuses[0]).toHaveAttribute("aria-atomic", "true");
  expect(statuses[0]).toHaveTextContent(new RegExp(`^${text}$`, "u"));
  return statuses[0] as HTMLElement;
}

describe("a Google sign-in that worked but Free Coach could not start (B2-20)", () => {
  it("says so in the AI picker, and Try again takes focus and signs in again", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountReply();
    await user.click(within(reply()).getByRole("button", { name: "More options" }));
    await user.click(google(panel("ai-picker") as HTMLElement));
    await answer({ status: "not-switched" }, NOT_SWITCHED_FEED);

    const row = result() as HTMLElement;
    expect(row.dataset.freeCoachResult).toBe("not-switched");
    expect(panel("ai-picker")?.contains(row)).toBe(true);
    expectOneStatus(row, NOT_SWITCHED);
    expect(row).not.toHaveTextContent("not finished");
    const tryAgain = within(row).getByRole("button", { name: "Try again" });
    expect(tryAgain).toHaveAccessibleDescription(NOT_SWITCHED);
    await waitFor(() => expectFocusOn(tryAgain));
    await user.keyboard("{Enter}");
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("says so in the reply with Cancel and Try again (B2-21)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountReply();
    await user.click(google(reply()));
    await answer({ status: "not-switched" }, NOT_SWITCHED_FEED);

    const row = result() as HTMLElement;
    expect(reply().contains(row)).toBe(true);
    expectOneStatus(row, NOT_SWITCHED);
    const tryAgain = within(row).getByRole("button", { name: "Try again" });
    await waitFor(() => expectFocusOn(tryAgain));
    expect(within(row).getByRole("button", { name: "Cancel" })).toBeEnabled();
    await user.click(tryAgain);
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("says so under the Settings row with Cancel and Try again (B2-22)", async () => {
    const user = userEvent.setup();
    const { bridge, answer, wizard } = await mountSettings();
    await pickFreeCoach(user);
    await answer({ status: "not-switched" }, NOT_SWITCHED_FEED);

    const failure = panel("free-coach") as HTMLElement;
    expectOneStatus(failure, NOT_SWITCHED);
    await user.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(bridge.freeCoachSignIn).toHaveBeenCalledTimes(2);
    wizard.controller.dispose();
  });

  it("shows the same line in the Chat notice, with Sign in again", async () => {
    const { say } = await createPhrasebook({ tag: "en", locale: "en-US" });
    const failure = { kind: "sign-in", reason: "not-switched" } as const;
    expect(freeCoachSignInResult(failure).map(say)).toEqual([NOT_SWITCHED]);
    expect(freeCoachSignInButton(failure)).toBe("freeCoachSignInAgain");
  });
});

describe("a no-credits sign-in that could not switch to Free Coach (B2-23)", () => {
  it("names no lane when no AI is selected, in the AI picker", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountReply(noAiBridge());
    await user.click(google(reply()));
    await answer({ status: "noCreditsUnchanged" }, NO_CREDITS_KEPT);

    const row = result() as HTMLElement;
    expect(row.dataset.freeCoachResult).toBe("no-credits");
    expectOneStatus(row, NO_CREDITS);
    const buy = within(row).getByRole("button", { name: "Buy credits" });
    await waitFor(() => expect(buy).toHaveFocus());
    expect(within(row).getByRole("button", { name: "Choose another AI" })).toBeEnabled();
    wizard.controller.dispose();
  });

  it("names no lane after Sign in again on the other-device row, with one Buy credits (B2-24)", async () => {
    setFeed(OTHER_DEVICE, false);
    const { answer } = await startFlows();
    act(() => useEnduragentStore.setState({ activeView: "settings" }));
    const wizard = mountWizard({ bridge: freeCoachActiveBridge(), placement: "settings" });
    await wizard.open();
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in again" }));
    setFeed(
      { ...OTHER_DEVICE, state: "signing-in", signIn: { phase: "waiting-for-browser" } },
      false,
    );
    await answer(
      { status: "noCreditsUnchanged" },
      { ...OTHER_DEVICE, lastFailure: { kind: "no-credits" } },
    );

    const row = result() as HTMLElement;
    expectOneStatus(row, NO_CREDITS);
    expect(row).not.toHaveTextContent("stays selected");
    const setup = row.closest('[data-setup-row="ai"]')?.parentElement ?? document.body;
    expect(within(setup).getAllByRole("button", { name: "Buy credits" })).toHaveLength(1);
    expect(within(setup).getByText("Signed in on another device")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(row).getByRole("button", { name: "Buy credits" })).toHaveFocus(),
    );
    expect(within(row).getByRole("button", { name: "Choose another AI" })).toBeEnabled();
    wizard.controller.dispose();
  });

  it("shows the same line under the other-device Chat notice", async () => {
    const { say } = await createPhrasebook({ tag: "en", locale: "en-US" });
    expect(freeCoachSignInResult({ kind: "no-credits" }).map(say)).toEqual([NO_CREDITS]);
  });

  it("still names another selected lane that stays selected", async () => {
    const user = userEvent.setup();
    const { answer, wizard } = await mountSettings(FREE_COACH_SIGNED_OUT, keyBridge());
    await pickFreeCoach(user);
    await answer({ status: "noCreditsUnchanged" }, NO_CREDITS_KEPT);

    expectOneStatus(
      result() as HTMLElement,
      "This Google account doesn’t have enough free credits for a reply, so OpenRouter stays selected.",
    );
    wizard.controller.dispose();
  });
});
