import { renderLocalized as render } from "./language-harness";
import { screen, within } from "@testing-library/react";
import type { FreeCoachView } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { useEnduragentStore } from "../src/state/store";
import { FreeCoachRow } from "../src/ui/free-coach/FreeCoachRow";
import { PrivacySection } from "../src/ui/settings/PrivacySection";
import {
  CONNECTED,
  USAGE_ON,
  USED_BEFORE_OTHER_LANE,
  startWith,
  stopFreeCoach,
} from "./free-coach-settings-harness";

afterEach(stopFreeCoach);

const NEVER_LINE =
  "Usage data never includes what you or the coach write, your Plan, your rides, power, heart rate or other training data. It never includes API keys, sign-in tokens, passwords, your name or your email.";

function account(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-free-coach-account]");
}

describe("Settings › Privacy and the Enduragent account", () => {
  it("offers Delete Enduragent account with no key when Free Coach was used before", async () => {
    await startWith(USED_BEFORE_OTHER_LANE);
    render(<PrivacySection />);
    const row = account();
    expect(row).not.toBeNull();
    expect(row).toHaveTextContent("Enduragent account");
    expect(row).toHaveTextContent(/You used Free Coach on this \w+ before\./u);
    expect(
      within(row as HTMLElement).getByRole("button", { name: "Delete Enduragent account" }),
    ).toBeEnabled();
  });

  it.each<[string, FreeCoachView | null, boolean]>([
    ["Free Coach was never used", FREE_COACH_SIGNED_OUT, true],
    [
      "the account was erased, also after a relaunch (CL-015)",
      { ...FREE_COACH_SIGNED_OUT, selected: true },
      true,
    ],
    ["a key is stored, so the row owns Delete", CONNECTED, true],
    ["there is no Google client ID", USED_BEFORE_OTHER_LANE, false],
    ["the feed has no Free Coach view yet", null, true],
  ])("shows no Delete when %s", async (_, feed, offered) => {
    await startWith(feed, { offered });
    render(<PrivacySection />);
    expect(account()).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Enduragent account" })).toBeNull();
  });

  it("disables Delete in Privacy and in the Settings row while a sign-in runs (CL-007)", async () => {
    const keyless: FreeCoachView = {
      ...FREE_COACH_SIGNED_OUT,
      state: "signing-in",
      selected: true,
      usedBefore: true,
      signIn: { phase: "waiting-for-browser" },
    };
    await startWith(keyless);
    render(<PrivacySection />);
    expect(
      within(account() as HTMLElement).getByRole("button", { name: "Delete Enduragent account" }),
    ).toBeDisabled();
    stopFreeCoach();

    await startWith({
      ...CONNECTED,
      state: "signing-in",
      signIn: { phase: "waiting-for-browser" },
    });
    render(
      <FreeCoachRow
        switchAi={({ disabled }) => (
          <button type="button" disabled={disabled}>
            Switch AI
          </button>
        )}
      />,
    );
    const row = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
    expect(
      within(row as HTMLElement).getByRole("button", { name: "Delete Enduragent account" }),
    ).toBeDisabled();
  });

  it.each([
    ["Free Coach is offered", true],
    ["there is no Google client ID", false],
  ])("says the same never-sent line and shows no lists when %s", async (_, offered) => {
    await startWith(USED_BEFORE_OTHER_LANE, { offered, usage: USAGE_ON });
    render(<PrivacySection />);
    const section = screen.getByRole("region", { name: "Privacy" });
    expect(section.querySelector("[data-privacy-never]")).toHaveTextContent(NEVER_LINE);
    expect(within(section).queryAllByRole("listitem")).toEqual([]);
    expect(section).not.toHaveTextContent("Google account");
    expect(useEnduragentStore.getState().freeCoachFlows.offered).toBe(offered);
  });
});
