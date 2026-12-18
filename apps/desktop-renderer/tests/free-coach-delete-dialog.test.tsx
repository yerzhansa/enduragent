import { renderLocalized as render } from "./language-harness";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FreeCoachView } from "@enduragent/coach-contract";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { FreeCoachRow, useFreeCoachRowShown } from "../src/ui/free-coach/FreeCoachRow";
import { SignInStatus } from "../src/ui/free-coach/SignInStatus";
import { PrivacySection } from "../src/ui/settings/PrivacySection";
import {
  CONNECTED,
  USED_BEFORE_OTHER_LANE,
  answer,
  setFeed,
  startWith,
  stopFreeCoach,
} from "./free-coach-settings-harness";

afterEach(stopFreeCoach);

const TITLE = "Delete your Enduragent account?";
const COPY =
  /^Your free credits are erased, and this Google account gets no new ones for 24 months\. Chats and Plan stay on this \w+\.$/u;
const FAILED = /^The account wasn’t deleted, and nothing changed on this \w+\.$/u;
const ERASED_KEYLESS: FreeCoachView = { ...FREE_COACH_SIGNED_OUT, selected: true };

function SettingsHost(): ReactElement {
  const shown = useFreeCoachRowShown();
  return (
    <>
      {shown ? (
        <FreeCoachRow
          switchAi={({ disabled }) => (
            <button type="button" disabled={disabled}>
              Switch AI
            </button>
          )}
        />
      ) : (
        <p>AI choice</p>
      )}
      <PrivacySection />
    </>
  );
}

function dialog(): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    '[data-inline-confirmation="delete-enduragent-account"]',
  );
  if (found === null) throw new Error("no delete dialog");
  return found;
}

function dialogGone(): boolean {
  return document.querySelector('[data-inline-confirmation="delete-enduragent-account"]') === null;
}

function rowDelete(): HTMLElement {
  const row = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
  return within(row as HTMLElement).getByRole("button", { name: "Delete Enduragent account" });
}

function expectFocusOn(target: HTMLElement): void {
  expect(target).toHaveFocus();
  expect(target).toBeEnabled();
}

function cancelSignIn(): HTMLElement {
  return within(dialog()).getByRole("button", { name: "Cancel sign-in" });
}

function deleting(): HTMLElement {
  return within(dialog()).getByRole("button", { name: "Deleting…" });
}

function privacyAccount(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-free-coach-account]");
  if (found === null) throw new Error("no Enduragent account row in Privacy");
  return found;
}

describe("deleting the Enduragent account from the Settings row", () => {
  it("confirms, deletes, fails with Try again, then takes the Google step", async () => {
    const test = await startWith(CONNECTED);
    const user = userEvent.setup();
    render(<SettingsHost />);

    await user.click(rowDelete());
    const confirm = within(dialog()).getByRole("group", { name: TITLE });
    expect(within(confirm).getByText(COPY)).toBeVisible();
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(
      within(confirm).getByRole("button", { name: "Delete account" }).querySelector("svg"),
    ).toBeNull();
    expect(rowDelete()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Switch AI" })).toBeDisabled();

    await user.click(within(confirm).getByRole("button", { name: "Delete account" }));
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledOnce();
    setFeed({ ...CONNECTED, state: "deleting", erase: { phase: "erase-with-key" } });
    const busy = deleting();
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy).toHaveFocus();
    expect(within(dialog()).getByRole("button", { name: "Cancel" })).toBeDisabled();

    setFeed({ ...CONNECTED, lastFailure: { kind: "delete" } });
    await answer(test.erase(), { status: "failed" });
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(FAILED);
    const tryAgain = within(dialog()).getByRole("button", { name: "Try again" });
    expect(tryAgain.querySelector("svg")).toBeNull();
    expect(tryAgain).toHaveFocus();

    test.nextErase();
    await user.click(tryAgain);
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledTimes(2);
    setFeed({ ...CONNECTED, state: "deleting", erase: { phase: "google-for-erase" } });
    expectFocusOn(cancelSignIn());
    const wait = dialog();
    expect(wait).toHaveTextContent(
      "Finish signing in with Google in your browser to delete the account.",
    );
    expect(within(wait).getByRole("status")).toHaveTextContent("Waiting for browser…");
    expect(
      within(wait)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Open the sign-in page again", "Cancel sign-in"]);
    await user.click(within(wait).getByRole("button", { name: "Open the sign-in page again" }));
    expect(test.bridge.freeCoachReopen).toHaveBeenCalledOnce();
    expect(test.bridge.freeCoachSignIn).not.toHaveBeenCalled();
    cancelSignIn().focus();
    setFeed({ ...CONNECTED, state: "deleting", erase: { phase: "erase-with-code" } });
    expect(deleting()).toHaveFocus();

    setFeed({ ...CONNECTED, lastFailure: { kind: "delete" } });
    await answer(test.erase(), { status: "failed" });
    const fresh = within(dialog()).getByRole("button", { name: "Try again" });
    expect(fresh.querySelector("svg")).not.toBeNull();
    test.nextErase();
    await user.click(fresh);
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledTimes(3);
  });

  it("clears a leftover sign-in result when the confirmation opens (E01)", async () => {
    const otherDevice: FreeCoachView = { ...CONNECTED, state: "other-device" };
    const test = await startWith(otherDevice);
    const user = userEvent.setup();
    render(
      <>
        <SettingsHost />
        <SignInStatus placement="settings" activeProvider="enduragent-free" />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    setFeed({ ...otherDevice, lastFailure: { kind: "sign-in", reason: "rate-limited" } });
    await answer(test.signIn, { status: "rate-limited" });
    expect(document.querySelector("[data-free-coach-result]")).toHaveTextContent(
      "Too many sign-ins, so try again later.",
    );

    await user.click(rowDelete());
    expect(document.querySelector("[data-free-coach-result]")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Cancel" })).toEqual([
      within(dialog()).getByRole("button", { name: "Cancel" }),
    ]);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("goes back to Delete when Cancel or Cancel sign-in is pressed", async () => {
    const test = await startWith(CONNECTED);
    const user = userEvent.setup();
    render(<SettingsHost />);

    await user.click(rowDelete());
    await user.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(dialogGone()).toBe(true);
    expectFocusOn(rowDelete());

    await user.click(rowDelete());
    await user.click(within(dialog()).getByRole("button", { name: "Delete account" }));
    setFeed({ ...CONNECTED, state: "deleting", erase: { phase: "google-for-erase" } });
    await user.click(within(dialog()).getByRole("button", { name: "Cancel sign-in" }));
    expect(test.bridge.freeCoachCancel).toHaveBeenCalledOnce();
    setFeed(CONNECTED);
    await answer(test.erase(), { status: "canceled" });
    expect(dialogGone()).toBe(true);
    expectFocusOn(rowDelete());
  });

  it.each<[string, FreeCoachView]>([
    ["with the key", CONNECTED],
    [
      "with no key (D-018)",
      { ...FREE_COACH_SIGNED_OUT, state: "out-of-credits", selected: true, usedBefore: true },
    ],
  ])(
    "focuses Delete only once it is enabled when the cancel answer comes before the feed (%s)",
    async (_, before) => {
      const test = await startWith(before);
      const user = userEvent.setup();
      render(<SettingsHost />);
      await user.click(rowDelete());
      await user.click(
        within(dialog()).getByRole("button", {
          name: before.keyStored ? "Delete account" : "Continue with Google",
        }),
      );
      setFeed({ ...before, state: "deleting", erase: { phase: "google-for-erase" } });
      await user.click(cancelSignIn());
      await answer(test.erase(), { status: "canceled" });
      expect(dialogGone()).toBe(true);
      expect(rowDelete()).toBeDisabled();
      expect(rowDelete()).not.toHaveFocus();

      setFeed(before);
      expectFocusOn(rowDelete());
    },
  );

  it("shows the AI choice after erased when Free Coach was the selected AI", async () => {
    const test = await startWith(CONNECTED);
    const user = userEvent.setup();
    render(<SettingsHost />);
    await user.click(rowDelete());
    await user.click(within(dialog()).getByRole("button", { name: "Delete account" }));
    setFeed({ ...CONNECTED, state: "deleting", erase: { phase: "erase-with-key" } });
    setFeed(ERASED_KEYLESS);
    await answer(test.erase(), { status: "erased" });

    expect(screen.getByText("AI choice")).toBeVisible();
    expect(dialogGone()).toBe(true);
    expect(document.querySelector("[data-free-coach-account]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Enduragent account" })).toBeNull();
    expect(test.bridge.freeCoachSignOut).not.toHaveBeenCalled();
  });

  it("keeps the keyless row through a delete it started (D-018)", async () => {
    const keyless: FreeCoachView = {
      ...FREE_COACH_SIGNED_OUT,
      state: "out-of-credits",
      selected: true,
      usedBefore: true,
    };
    const test = await startWith(keyless);
    const user = userEvent.setup();
    render(<SettingsHost />);
    await user.click(rowDelete());
    await user.click(within(dialog()).getByRole("button", { name: "Continue with Google" }));
    setFeed({ ...keyless, state: "deleting", erase: { phase: "google-for-erase" } });
    expect(document.querySelector('[data-setup-row="ai"]')).not.toBeNull();
    expect(within(dialog()).getByRole("status")).toHaveTextContent("Waiting for browser…");
    setFeed({ ...keyless, lastFailure: { kind: "delete" } });
    await answer(test.erase(), { status: "failed" });
    const tryAgain = within(dialog()).getByRole("button", { name: "Try again" });
    expect(tryAgain.querySelector("svg")).not.toBeNull();
  });
});

describe("deleting the Enduragent account from Settings › Privacy", () => {
  it("runs the same steps and keeps the other lane selected (B5-07 to B5-11, CL-014)", async () => {
    const test = await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    expect(screen.getByText("AI choice")).toBeVisible();

    const entry = within(privacyAccount()).getByRole("button", {
      name: "Delete Enduragent account",
    });
    await user.click(entry);
    expect(entry).toBeDisabled();
    const confirm = within(dialog()).getByRole("group", { name: TITLE });
    expect(within(confirm).getByText(COPY)).toBeVisible();
    const google = within(confirm).getByRole("button", { name: "Continue with Google" });
    expect(google.querySelector("svg")).not.toBeNull();
    await user.click(google);
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledOnce();

    setFeed({ ...USED_BEFORE_OTHER_LANE, state: "deleting", erase: { phase: "google-for-erase" } });
    expect(within(dialog()).getByRole("status")).toHaveTextContent("Waiting for browser…");
    expectFocusOn(cancelSignIn());
    setFeed({ ...USED_BEFORE_OTHER_LANE, state: "deleting", erase: { phase: "erase-with-code" } });
    expect(deleting()).toHaveAttribute("aria-disabled", "true");
    expect(deleting()).toHaveFocus();

    setFeed({ ...USED_BEFORE_OTHER_LANE, lastFailure: { kind: "delete" } });
    await answer(test.erase(), { status: "failed" });
    const tryAgain = within(dialog()).getByRole("button", { name: "Try again" });
    expect(tryAgain.querySelector("svg")).not.toBeNull();
    test.nextErase();
    await user.click(tryAgain);
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledTimes(2);
    setFeed({ ...USED_BEFORE_OTHER_LANE, state: "deleting", erase: { phase: "erase-with-code" } });
    setFeed(FREE_COACH_SIGNED_OUT);
    await answer(test.erase(), { status: "erased" });

    expect(screen.getByText("AI choice")).toBeVisible();
    expect(dialogGone()).toBe(true);
    const account = privacyAccount();
    expect(account).toHaveTextContent("Enduragent account");
    const result = within(account).getByRole("status");
    expect(result).toHaveTextContent("Your Enduragent account was deleted.");
    expect(result).toHaveFocus();
    expect(within(account).queryByRole("button")).toBeNull();
    expect(test.bridge.freeCoachSignIn).not.toHaveBeenCalled();
  });

  it("shows the result line at once when the erased answer comes before the feed (CL-013)", async () => {
    const test = await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    await user.click(
      within(privacyAccount()).getByRole("button", { name: "Delete Enduragent account" }),
    );
    await user.click(within(dialog()).getByRole("button", { name: "Continue with Google" }));
    setFeed({ ...USED_BEFORE_OTHER_LANE, state: "deleting", erase: { phase: "erase-with-code" } });
    await answer(test.erase(), { status: "erased" });

    expect(dialogGone()).toBe(true);
    const result = within(privacyAccount()).getByRole("status");
    expect(result).toHaveTextContent("Your Enduragent account was deleted.");
    expect(result).toHaveFocus();
    expect(within(privacyAccount()).queryByRole("button")).toBeNull();

    setFeed(FREE_COACH_SIGNED_OUT);
    expect(within(privacyAccount()).getByRole("status")).toBe(result);
    expect(result).toHaveFocus();
  });

  it("offers Delete again, with no result line, once Free Coach is used again after an erase", async () => {
    const test = await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    await user.click(
      within(privacyAccount()).getByRole("button", { name: "Delete Enduragent account" }),
    );
    await user.click(within(dialog()).getByRole("button", { name: "Continue with Google" }));
    setFeed(FREE_COACH_SIGNED_OUT);
    await answer(test.erase(), { status: "erased" });
    expect(within(privacyAccount()).getByRole("status")).toBeVisible();

    setFeed(USED_BEFORE_OTHER_LANE);
    expect(privacyAccount()).not.toHaveTextContent("Your Enduragent account was deleted.");
    expect(
      within(privacyAccount()).getByRole("button", { name: "Delete Enduragent account" }),
    ).toBeEnabled();
  });

  it("focuses the Privacy Delete only once it is enabled when the cancel answer comes first", async () => {
    const test = await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    const entry = within(privacyAccount()).getByRole("button", {
      name: "Delete Enduragent account",
    });
    await user.click(entry);
    await user.click(within(dialog()).getByRole("button", { name: "Continue with Google" }));
    setFeed({ ...USED_BEFORE_OTHER_LANE, state: "deleting", erase: { phase: "google-for-erase" } });
    await user.click(cancelSignIn());
    await answer(test.erase(), { status: "canceled" });
    expect(entry).toBeDisabled();
    expect(entry).not.toHaveFocus();

    setFeed(USED_BEFORE_OTHER_LANE);
    expectFocusOn(entry);
  });

  it("does not start a delete while a sign-in started elsewhere runs", async () => {
    const test = await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    await user.click(
      within(privacyAccount()).getByRole("button", { name: "Delete Enduragent account" }),
    );
    setFeed({
      ...USED_BEFORE_OTHER_LANE,
      state: "signing-in",
      signIn: { phase: "waiting-for-browser" },
    });
    const confirm = within(dialog()).getByRole("button", { name: "Continue with Google" });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(test.bridge.freeCoachDelete).not.toHaveBeenCalled();
  });

  it("goes back to the Privacy entry with focus on Delete after Cancel", async () => {
    await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    const entry = within(privacyAccount()).getByRole("button", {
      name: "Delete Enduragent account",
    });
    await user.click(entry);
    await user.keyboard("{Escape}");
    expect(dialogGone()).toBe(true);
    expectFocusOn(entry);
  });

  it("keeps Delete history a separate action and deletes nothing on this computer", async () => {
    const test = await startWith(USED_BEFORE_OTHER_LANE);
    const user = userEvent.setup();
    render(<SettingsHost />);
    await user.click(
      within(privacyAccount()).getByRole("button", { name: "Delete Enduragent account" }),
    );
    expect(within(dialog()).queryByRole("button", { name: /history/iu })).toBeNull();
    expect(within(dialog()).getByText(COPY)).toHaveTextContent("Chats and Plan stay");
    await user.click(within(dialog()).getByRole("button", { name: "Continue with Google" }));
    expect(test.bridge.freeCoachSignOut).not.toHaveBeenCalled();
    expect(test.bridge.freeCoachDelete).toHaveBeenCalledOnce();
  });
});
