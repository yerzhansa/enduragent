import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesktopUpdateState } from "../src/update/controller";
import { resetFocusLanding } from "../src/ui/focus-landing";
import { followControlUse } from "../src/usage-events/controls";
import { bindUsageRecorder } from "../src/usage-events/record";
import type { RendererUsageEvent } from "../src/usage-events/types";
import {
  activePageButton,
  isOff,
  resetUpdatePage,
  settingsAnnouncement,
  settingsButton,
  showUpdatePage,
  sidebarButton,
} from "./update-harness";

const version = "0.18.0";
const PROGRESS = {
  percent: 40,
  transferredBytes: 40,
  totalBytes: 100,
  bytesPerSecond: 0,
} as const;

const STORE_CLICKS: readonly DesktopUpdateState[] = [
  { status: "available" },
  { status: "asking-store" },
  { status: "asking-permission" },
  { status: "downloading", afterClick: true },
  { status: "downloading", afterClick: true, progress: PROGRESS },
  { status: "downloaded" },
  { status: "asking-restart" },
  { status: "downloaded", notice: "not-started" },
];

const MAC_CHECK: readonly DesktopUpdateState[] = [
  { status: "idle" },
  { status: "checking" },
  { status: "downloading", version },
  { status: "downloading", version, progress: PROGRESS },
  { status: "preparing", version },
  { status: "downloaded", version },
  { status: "installing", version },
];

const MAC_RESTART: readonly DesktopUpdateState[] = [
  { status: "downloaded", version },
  { status: "installing", version },
];

function buttonOf(find: () => HTMLButtonElement | null): HTMLButtonElement {
  const button = find();
  if (button === null) throw new TypeError("the button is not on the page");
  return button;
}

let recorded: RendererUsageEvent[] = [];

beforeEach(() => {
  recorded = [];
  bindUsageRecorder({ record: (event) => void recorded.push(event) });
  resetFocusLanding();
});

afterEach(() => {
  bindUsageRecorder(null);
  resetUpdatePage();
  resetFocusLanding();
});

describe("the focus on an update button", () => {
  it.each([
    ["the sidebar button through a click on a Store install", sidebarButton, STORE_CLICKS],
    ["the Settings button through a click on a Store install", settingsButton, STORE_CLICKS],
    ["the Settings button through a check on a Mac", settingsButton, MAC_CHECK],
    ["the sidebar button through a restart on a Mac", sidebarButton, MAC_RESTART],
  ] as const)("stays on %s, and it is one button all the time", async (_name, find, states) => {
    const [first, ...rest] = states;
    if (first === undefined) throw new TypeError("no first state");
    const page = await showUpdatePage(first);
    const button = buttonOf(find);
    act(() => button.focus());
    for (const state of rest) {
      page.publish(state);
      expect(find(), state.status).toBe(button);
      expect(button, state.status).toHaveFocus();
      expect(button.disabled, `a browser takes the focus away in ${state.status}`).toBe(false);
    }
  });

  it("keeps one spoken region in Settings while the bar comes and goes", async () => {
    const page = await showUpdatePage({ status: "checking" });
    const region = settingsAnnouncement();
    page.publish({ status: "downloading", version });
    expect(settingsAnnouncement()).toBe(region);
    page.publish({ status: "downloaded", version });
    expect(settingsAnnouncement()).toBe(region);
  });

  it.each([
    ["the sidebar", sidebarButton],
    ["Settings", settingsButton],
  ] as const)("does not let Enter through in %s while the button is off", async (_place, find) => {
    const page = await showUpdatePage({ status: "downloaded" });
    const button = buttonOf(find);
    act(() => button.focus());
    page.publish({ status: "asking-restart" });
    expect(isOff(button)).toBe(true);
    expect(button).toHaveFocus();
    await userEvent.keyboard("{Enter} ");
    await page.settle();
    expect(page.calls()).toEqual({ check: 0, download: 0, restart: 0 });
    expect(recorded).toEqual([]);
  });

  it("does not move when a button appears", async () => {
    const page = await showUpdatePage({ status: "idle" });
    act(() => activePageButton().focus());
    page.publish({ status: "available" });
    expect(activePageButton()).toHaveFocus();
  });
});

describe("the focus when the sidebar button goes away", () => {
  it.each([
    [{ status: "asking-store" }, { status: "current" }],
    [{ status: "asking-restart" }, { status: "current" }],
    [{ status: "available" }, { status: "downloading" }],
    [
      { status: "downloaded", version },
      { status: "failed", stage: "check" },
    ],
  ] satisfies readonly (readonly [DesktopUpdateState, DesktopUpdateState])[])(
    "goes from the button to the active page in the menu, from %j to %j",
    async (before, after) => {
      const page = await showUpdatePage({ status: "available" });
      act(() => buttonOf(sidebarButton).focus());
      page.publish(before);
      page.publish(after);
      expect(sidebarButton()).toBeNull();
      expect(activePageButton()).toHaveFocus();
      expect(activePageButton()).toHaveAccessibleName("Settings");
    },
  );

  it("stays where the athlete is", async () => {
    const page = await showUpdatePage({ status: "available" });
    const feedback = screen.getByRole("button", { name: "Feedback" });
    act(() => feedback.focus());
    page.publish({ status: "current" });
    expect(feedback).toHaveFocus();
  });

  it("does not pull a person into the menu who has the focus nowhere", async () => {
    const page = await showUpdatePage({ status: "available" });
    page.publish({ status: "current" });
    expect(document.body).toHaveFocus();
  });

  it("forgets that the button had the focus earlier", async () => {
    const page = await showUpdatePage({ status: "available" });
    act(() => buttonOf(sidebarButton).focus());
    act(() => buttonOf(sidebarButton).blur());
    page.publish({ status: "current" });
    expect(document.body).toHaveFocus();
    page.publish({ status: "available" });
    page.publish({ status: "current" });
    expect(document.body).toHaveFocus();
  });
});

describe("a press on an update button that is off and has the focus", () => {
  const PLACES = [
    ["sidebar", sidebarButton],
    ["Settings", settingsButton],
  ] as const;

  async function pressAgain(button: HTMLButtonElement): Promise<void> {
    expect(document.activeElement).toBe(button);
    expect(isOff(button)).toBe(true);
    const before = recorded.length;
    const stop = followControlUse(document, { record: (event) => void recorded.push(event) });
    const user = userEvent.setup();
    await user.click(button);
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    stop();
    expect(recorded.slice(before)).toEqual([]);
  }

  it.each(PLACES)("does nothing in the %s while Windows is asking", async (_place, find) => {
    const page = await showUpdatePage({ status: "available" });
    const button = buttonOf(find);
    act(() => button.focus());
    page.publish({ status: "asking-permission" });
    await pressAgain(button);
    expect(page.calls()).toEqual({ check: 0, download: 0, restart: 0 });
  });

  it.each(PLACES)(
    "does not restart twice in the %s before the app answers",
    async (_place, find) => {
      const page = await showUpdatePage({ status: "downloaded", version });
      page.bridge.restartToUpdate.mockReturnValue(new Promise(() => undefined));
      const button = buttonOf(find);
      act(() => button.focus());
      await userEvent.setup().keyboard("{Enter}");
      expect(page.calls()).toEqual({ check: 0, download: 0, restart: 1 });
      expect(recorded.map((event) => event.name)).toEqual(["update_restart_pressed"]);
      await pressAgain(button);
      expect(page.calls()).toEqual({ check: 0, download: 0, restart: 1 });
    },
  );
});
