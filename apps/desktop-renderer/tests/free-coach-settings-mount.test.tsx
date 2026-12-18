import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FreeCoachView } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { SETUP_CREDENTIAL_EDIT_EVENT } from "../src/ui/settings/CredentialsSection";
import {
  CONNECTED,
  answer,
  setFeed,
  startWith,
  stopFreeCoach,
} from "./free-coach-settings-harness";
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

const OTHER_DEVICE: FreeCoachView = { ...CONNECTED, state: "other-device", credits: 32 };
const SIGNED_OUT: FreeCoachView = { ...FREE_COACH_SIGNED_OUT, selected: true, usedBefore: true };

afterEach(() => {
  stopFreeCoach();
  resetOnboardingStore();
});

function freeCoachSelected(): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.llmConfiguration.mockResolvedValue({
    ...TEST_LLM_CONFIGURATION,
    active: { provider: "enduragent-free", model: "example/model-a", kind: "listed" },
  });
  return bridge;
}

async function mountSettings(feed: FreeCoachView) {
  const fake = await startWith(feed);
  const wizard = mountWizard({ bridge: freeCoachSelected(), placement: "settings" });
  await wizard.open();
  return { ...fake, wizard };
}

const aiRows = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-setup-row="ai"]'));
const freeCoachRow = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-setup-row="ai"][data-provider="enduragent-free"]');
const trigger = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-setup-trigger="ai"]');

function expectFocusOn(target: HTMLElement | null): void {
  expect(target).not.toBeNull();
  expect(target).toBeEnabled();
  expect(target).toHaveFocus();
}

describe("the Free Coach row in the Settings AI row", () => {
  it("takes the AI row's place while Free Coach is the AI, with Switch AI on the lane menu", async () => {
    const user = userEvent.setup();
    const { wizard } = await mountSettings(CONNECTED);
    expect(aiRows()).toHaveLength(1);
    const row = freeCoachRow() as HTMLElement;
    expect(row).not.toBeNull();
    const switchAi = within(row).getByRole("button", { name: "Switch AI" });
    expect(switchAi).toHaveTextContent("Switch AI");
    expect(switchAi).toHaveAttribute("data-setup-trigger", "ai");
    await openLaneMenu(user);
    const free = document.querySelector<HTMLElement>('[data-lane="free-coach"]');
    expect(free).toHaveAttribute("aria-checked", "true");
    expect(free).toHaveTextContent("42 credits left");
    wizard.controller.dispose();
  });

  it("keeps the AI row as today when Free Coach is not the AI", async () => {
    const { wizard } = await mountSettings({ ...CONNECTED, selected: false });
    expect(freeCoachRow()).toBeNull();
    expect(aiRows()).toHaveLength(1);
    expect(trigger()).toHaveTextContent("Change");
    wizard.controller.dispose();
  });

  it("keeps Free Coach until the new lane connects when Switch AI picks an API key (D-014)", async () => {
    const user = userEvent.setup();
    const { wizard } = await mountSettings(CONNECTED);
    await openLaneMenu(user);
    await user.click(document.querySelector<HTMLElement>('[data-lane="api-key"]') as HTMLElement);
    await waitFor(() => expect(laneMenu()).toBeNull());

    expect(panel("api-key")).not.toBeNull();
    expect(freeCoachRow()).not.toBeNull();
    expect(within(freeCoachRow() as HTMLElement).getByText("42 credits left")).toBeVisible();

    setFeed({ ...CONNECTED, selected: false, keyStored: false });
    expect(freeCoachRow()).toBeNull();
    expect(aiRows()).toHaveLength(1);
    wizard.controller.dispose();
  });
});

describe("Edit from Settings › Credentials after the Free Coach row goes", () => {
  it("still opens the lane's panel on the AI row's new trigger", async () => {
    const { wizard } = await mountSettings(CONNECTED);
    setFeed({ ...CONNECTED, selected: false });
    expect(freeCoachRow()).toBeNull();
    act(() => {
      trigger()?.dispatchEvent(
        new CustomEvent(SETUP_CREDENTIAL_EDIT_EVENT, { detail: { credential: "openrouter" } }),
      );
    });
    await waitFor(() => expect(panel("openrouter")).not.toBeNull());
    wizard.controller.dispose();
  });
});

describe("a Free Coach sign-in from the AI row while Free Coach stays selected with no key", () => {
  it("shows the Google wait under the AI row", async () => {
    const user = userEvent.setup();
    const { bridge, wizard } = await mountSettings(SIGNED_OUT);
    expect(freeCoachRow()).toBeNull();
    await openLaneMenu(user);
    await user.click(
      document.querySelector<HTMLElement>('[data-lane="free-coach"]') as HTMLElement,
    );
    expect(bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    setFeed({ ...SIGNED_OUT, state: "signing-in", signIn: { phase: "waiting-for-browser" } });
    const wait = panel("free-coach") as HTMLElement;
    expect(wait).not.toBeNull();
    expect(within(wait).getByRole("status")).toHaveTextContent("Waiting for browser…");
    wizard.controller.dispose();
  });
});

describe("where focus lands around the Free Coach row", () => {
  it("moves focus to Change when the row goes after Sign out", async () => {
    const user = userEvent.setup();
    const { signOut, wizard } = await mountSettings(CONNECTED);
    await user.click(
      within(freeCoachRow() as HTMLElement).getByRole("button", { name: "Sign out" }),
    );
    setFeed(SIGNED_OUT);
    await answer(signOut, { status: "signed-out" });
    expect(freeCoachRow()).toBeNull();
    await waitFor(() => expectFocusOn(trigger()));
    expect(trigger()).toHaveTextContent("Change");
    wizard.controller.dispose();
  });

  it("moves focus to Change when the row goes after the account is erased", async () => {
    const { wizard } = await mountSettings(CONNECTED);
    act(() =>
      within(freeCoachRow() as HTMLElement)
        .getByRole("button", { name: "Delete Enduragent account" })
        .focus(),
    );
    setFeed({ ...FREE_COACH_SIGNED_OUT, selected: true });
    expect(freeCoachRow()).toBeNull();
    await waitFor(() => expectFocusOn(trigger()));
    wizard.controller.dispose();
  });

  it("focuses Sign in again when the row's own sign-in is canceled", async () => {
    const user = userEvent.setup();
    const { bridge, signIn, wizard } = await mountSettings(OTHER_DEVICE);
    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    setFeed({ ...OTHER_DEVICE, signIn: { phase: "waiting-for-browser" } });
    const cancel = await screen.findByRole("button", { name: "Cancel sign-in" });
    await user.click(cancel);
    expect(bridge.freeCoachCancel).toHaveBeenCalledOnce();
    setFeed(OTHER_DEVICE);
    await answer(signIn, { status: "canceled" });
    await waitFor(() => expectFocusOn(screen.getByRole("button", { name: "Sign in again" })));
    wizard.controller.dispose();
  });

  it("focuses the first row action when the row's own sign-in connects", async () => {
    const user = userEvent.setup();
    const { signIn, wizard } = await mountSettings(OTHER_DEVICE);
    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    setFeed({ ...OTHER_DEVICE, signIn: { phase: "completing-sign-in" } });
    setFeed(CONNECTED);
    await answer(signIn, { status: "rotated" });
    await waitFor(() => expectFocusOn(screen.getByRole("button", { name: "Buy credits" })));
    wizard.controller.dispose();
  });
});
