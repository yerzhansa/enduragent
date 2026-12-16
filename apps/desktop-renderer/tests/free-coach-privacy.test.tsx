import { renderLocalized as render } from "./language-harness";
import { screen, within } from "@testing-library/react";
import type { FreeCoachView } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { useEnduragentStore } from "../src/state/store";
import { FreeCoachRow } from "../src/ui/free-coach/FreeCoachRow";
import { PrivacySection } from "../src/ui/settings/PrivacySection";
import { PRIVACY_SENT, PRIVACY_SENT_NO_CHECK_IN } from "../src/ui/usage/copy";
import {
  CONNECTED,
  USAGE_ON,
  USED_BEFORE_OTHER_LANE,
  startWith,
  stopFreeCoach,
} from "./free-coach-settings-harness";

afterEach(stopFreeCoach);

const SENT_LINE =
  "When free credits run low, run out or are paused, when you press Buy credits, and when you delete your Enduragent account";
const FREE_MODEL_LINE = "When a free model is offered, and when it is used";

function account(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-free-coach-account]");
}

function list(name: string): string[] {
  const heading = screen.getByRole("heading", { name });
  const items = heading.parentElement?.querySelectorAll("li") ?? [];
  return [...items].map((item) => item.textContent ?? "");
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

  it("names the Google account under Never sent and adds the Free Coach line to What we send", async () => {
    await startWith(USED_BEFORE_OTHER_LANE, { usage: USAGE_ON });
    render(<PrivacySection />);
    expect(list("Never sent")).toContain("Your name, email or Google account");
    const sent = list("What we send");
    expect(sent).toContain(SENT_LINE);
    expect(sent.indexOf(SENT_LINE)).toBe(sent.indexOf(FREE_MODEL_LINE) + 1);
    expect(sent).toHaveLength(PRIVACY_SENT.length + 1);
  });

  it("adds the line also with the daily check-in off", async () => {
    await startWith(USED_BEFORE_OTHER_LANE, { usage: { ...USAGE_ON, checkInOffBy: "X=1" } });
    render(<PrivacySection />);
    const sent = list("What we send");
    expect(sent).toContain(SENT_LINE);
    expect(sent).toHaveLength(PRIVACY_SENT_NO_CHECK_IN.length + 1);
  });

  it("shows today's lists with no Google client ID", async () => {
    await startWith(USED_BEFORE_OTHER_LANE, { offered: false, usage: USAGE_ON });
    render(<PrivacySection />);
    expect(list("What we send")).not.toContain(SENT_LINE);
    expect(list("What we send")).toHaveLength(PRIVACY_SENT.length);
    expect(list("Never sent")).not.toContain("Your name, email or Google account");
    expect(useEnduragentStore.getState().freeCoachFlows.offered).toBe(false);
  });
});
