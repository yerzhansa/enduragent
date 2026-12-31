import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesktopUpdateState } from "../src/update/controller";
import { bindUsageRecorder } from "../src/usage-events/record";
import type { RendererUsageEvent } from "../src/usage-events/types";
import {
  isOff,
  resetUpdatePage,
  settingsAnnouncement,
  settingsBar,
  settingsButton,
  settingsText,
  showUpdatePage,
  sidebarAnnouncement,
  sidebarButton,
} from "./update-harness";

const MB = 1_048_576;
const PROGRESS = {
  percent: 40,
  transferredBytes: Math.round(74.4 * MB),
  totalBytes: 186 * MB,
  bytesPerSecond: Math.round(5.2 * MB),
} as const;
const NO_SPEED = { ...PROGRESS, bytesPerSecond: 0 } as const;
const version = "0.18.0";

interface Shown {
  readonly text: string;
  readonly off: boolean;
  readonly name: string;
}

const on = (text: string, name = text): Shown => ({ text, off: false, name });
const off = (text: string, name = text): Shown => ({ text, off: true, name });

interface Row {
  readonly row: string;
  readonly state: DesktopUpdateState;
  readonly sidebar: (Shown & { readonly says?: string }) | null;
  readonly settings: {
    readonly text: string;
    readonly says?: string;
    readonly button: Shown | null;
    readonly bar?: "moving" | 40;
  };
  readonly click: "check" | "download" | "restart" | null;
}

const ROWS: readonly Row[] = [
  {
    row: "not checked yet",
    state: { status: "idle" },
    sidebar: null,
    settings: { text: "Check for updates", button: on("Check for updates") },
    click: "check",
  },
  {
    row: "no update",
    state: { status: "current" },
    sidebar: null,
    settings: { text: "Enduragent is up to date", button: on("Check for updates") },
    click: "check",
  },
  {
    row: "checking",
    state: { status: "checking" },
    sidebar: null,
    settings: {
      text: "Checking for updates",
      button: off("Checking…", "Checking for updates"),
    },
    click: null,
  },
  {
    row: "update waiting, not downloaded",
    state: { status: "available" },
    sidebar: on("Download update"),
    settings: { text: "An update is available", button: on("Download update") },
    click: "download",
  },
  {
    row: "update waiting, not downloaded, with a version",
    state: { status: "available", version },
    sidebar: on("Download update", "Download update 0.18.0"),
    settings: {
      text: "Update version 0.18.0 is available",
      button: on("Download update", "Download update 0.18.0"),
    },
    click: "download",
  },
  {
    row: "Download update clicked, the app asks the Store once more",
    state: { status: "asking-store" },
    sidebar: { ...off("Download update"), says: "" },
    settings: { text: "An update is available", button: off("Download update") },
    click: null,
  },
  {
    row: "Download update clicked, the app asks the Store once more, with a version",
    state: { status: "asking-store", version },
    sidebar: { ...off("Download update", "Download update 0.18.0"), says: "" },
    settings: {
      text: "Update version 0.18.0 is available",
      button: off("Download update", "Download update 0.18.0"),
    },
    click: null,
  },
  {
    row: "the Windows permission window is open",
    state: { status: "asking-permission" },
    sidebar: { ...off("Download update"), says: "" },
    settings: {
      text: "Windows is asking you to confirm the download",
      button: off("Download update"),
    },
    click: null,
  },
  {
    row: "the Windows permission window is open, with a version",
    state: { status: "asking-permission", version },
    sidebar: { ...off("Download update", "Download update 0.18.0"), says: "" },
    settings: {
      text: "Windows is asking you to confirm the download",
      button: off("Download update", "Download update 0.18.0"),
    },
    click: null,
  },
  {
    row: "silent download running",
    state: { status: "downloading", progress: PROGRESS },
    sidebar: null,
    settings: {
      text: "Downloading update — 40% (74.4 / 186.0 MB · 5.2 MB/s)",
      says: "Downloading update — 25%",
      button: off("Downloading…", "Downloading update"),
      bar: 40,
    },
    click: null,
  },
  {
    row: "silent download running, first number without a speed",
    state: { status: "downloading", progress: NO_SPEED },
    sidebar: null,
    settings: {
      text: "Downloading update — 40% (74.4 / 186.0 MB)",
      says: "Downloading update — 25%",
      button: off("Downloading…", "Downloading update"),
      bar: 40,
    },
    click: null,
  },
  {
    row: "silent download running, with a version",
    state: { status: "downloading", version, progress: PROGRESS },
    sidebar: null,
    settings: {
      text: "Downloading update 0.18.0 — 40% (74.4 / 186.0 MB · 5.2 MB/s)",
      says: "Downloading update 0.18.0 — 25%",
      button: off("Downloading…", "Downloading update 0.18.0"),
      bar: 40,
    },
    click: null,
  },
  {
    row: "silent download, before the first number",
    state: { status: "downloading" },
    sidebar: null,
    settings: {
      text: "Downloading update",
      button: off("Downloading…", "Downloading update"),
      bar: "moving",
    },
    click: null,
  },
  {
    row: "silent download, before the first number, with a version",
    state: { status: "downloading", version },
    sidebar: null,
    settings: {
      text: "Downloading update 0.18.0",
      button: off("Downloading…", "Downloading update 0.18.0"),
      bar: "moving",
    },
    click: null,
  },
  {
    row: "download after a click, before the first number",
    state: { status: "downloading", afterClick: true },
    sidebar: off("Downloading…", "Downloading update"),
    settings: {
      text: "Downloading update",
      button: off("Downloading…", "Downloading update"),
      bar: "moving",
    },
    click: null,
  },
  {
    row: "download after a click",
    state: { status: "downloading", progress: PROGRESS, afterClick: true },
    sidebar: off("Downloading…", "Downloading update"),
    settings: {
      text: "Downloading update — 40% (74.4 / 186.0 MB · 5.2 MB/s)",
      says: "Downloading update — 25%",
      button: off("Downloading…", "Downloading update"),
      bar: 40,
    },
    click: null,
  },
  {
    row: "download after a click, with a version",
    state: { status: "downloading", version, progress: PROGRESS, afterClick: true },
    sidebar: off("Downloading…", "Downloading update 0.18.0"),
    settings: {
      text: "Downloading update 0.18.0 — 40% (74.4 / 186.0 MB · 5.2 MB/s)",
      says: "Downloading update 0.18.0 — 25%",
      button: off("Downloading…", "Downloading update 0.18.0"),
      bar: 40,
    },
    click: null,
  },
  {
    row: "downloaded",
    state: { status: "downloaded", store: true },
    sidebar: on("Restart to update"),
    settings: { text: "An update is ready", button: on("Restart to update") },
    click: "restart",
  },
  {
    row: "downloaded, with a version",
    state: { status: "downloaded", version, store: true },
    sidebar: on("Restart to update", "Restart to update to version 0.18.0"),
    settings: {
      text: "Restart to update to version 0.18.0",
      button: on("Restart to update", "Restart to update to version 0.18.0"),
    },
    click: "restart",
  },
  {
    row: "Restart to update clicked, the app asks the Store once more",
    state: { status: "asking-restart" },
    sidebar: off("Restarting…", "Restarting to install the update"),
    settings: {
      text: "Restarting to install the update",
      button: off("Restarting…", "Restarting to install the update"),
    },
    click: null,
  },
  {
    row: "Restart to update clicked, the app asks the Store once more, with a version",
    state: { status: "asking-restart", version },
    sidebar: off("Restarting…", "Restarting to install update version 0.18.0"),
    settings: {
      text: "Restarting to install version 0.18.0",
      button: off("Restarting…", "Restarting to install version 0.18.0"),
    },
    click: null,
  },
  {
    row: "install or shutdown failed, app open again",
    state: { status: "failed", stage: "install" },
    sidebar: null,
    settings: { text: "The update was not installed", button: on("Try update again") },
    click: "check",
  },
  {
    row: "the same, after the next check",
    state: { status: "downloaded", notice: "not-installed", store: true },
    sidebar: on("Restart to update"),
    settings: { text: "The update was not installed", button: on("Restart to update") },
    click: "restart",
  },
  {
    row: "the same, after the next check, with a version",
    state: { status: "downloaded", version, notice: "not-installed", store: true },
    sidebar: on("Restart to update", "Restart to update to version 0.18.0"),
    settings: {
      text: "The update was not installed",
      button: on("Restart to update", "Restart to update to version 0.18.0"),
    },
    click: "restart",
  },
  {
    row: "the same after the 10-minute limit, if no silent download works",
    state: { status: "available", notice: "not-installed" },
    sidebar: on("Download update"),
    settings: { text: "The update was not installed", button: on("Download update") },
    click: "download",
  },
  {
    row: "the same after the 10-minute limit, with a version",
    state: { status: "available", version, notice: "not-installed" },
    sidebar: on("Download update", "Download update 0.18.0"),
    settings: {
      text: "The update was not installed",
      button: on("Download update", "Download update 0.18.0"),
    },
    click: "download",
  },
  {
    row: "check failed",
    state: { status: "failed", stage: "check" },
    sidebar: null,
    settings: { text: "Update check failed. Try again", button: on("Try update again") },
    click: "check",
  },
  {
    row: "Download update clicked, but no answer or an error",
    state: { status: "available", notice: "not-started" },
    sidebar: on("Download update"),
    settings: { text: "The update did not start. Try again", button: on("Download update") },
    click: "download",
  },
  {
    row: "Download update clicked, but no answer or an error, with a version",
    state: { status: "available", version, notice: "not-started" },
    sidebar: on("Download update", "Download update 0.18.0"),
    settings: {
      text: "The update did not start. Try again",
      button: on("Download update", "Download update 0.18.0"),
    },
    click: "download",
  },
  {
    row: "Restart to update clicked, but no answer or an error",
    state: { status: "downloaded", notice: "not-started", store: true },
    sidebar: on("Restart to update"),
    settings: { text: "The update did not start. Try again", button: on("Restart to update") },
    click: "restart",
  },
  {
    row: "Restart to update clicked, but no answer or an error, with a version",
    state: { status: "downloaded", version, notice: "not-started", store: true },
    sidebar: on("Restart to update", "Restart to update to version 0.18.0"),
    settings: {
      text: "The update did not start. Try again",
      button: on("Restart to update", "Restart to update to version 0.18.0"),
    },
    click: "restart",
  },
  {
    row: "download after a click failed",
    state: { status: "available", notice: "download-failed" },
    sidebar: on("Download update"),
    settings: { text: "Update download failed. Try again", button: on("Try update again") },
    click: "download",
  },
  {
    row: "download after a click failed, with a version",
    state: { status: "available", version, notice: "download-failed" },
    sidebar: on("Download update", "Download update 0.18.0"),
    settings: { text: "Update download failed. Try again", button: on("Try update again") },
    click: "download",
  },
  {
    row: "Store calls cannot run",
    state: { status: "store-managed" },
    sidebar: null,
    settings: { text: "The Microsoft Store updates Enduragent", button: null },
    click: null,
  },
];

let recorded: RendererUsageEvent[] = [];

beforeEach(() => {
  recorded = [];
  bindUsageRecorder({ record: (event) => void recorded.push(event) });
});

afterEach(() => {
  bindUsageRecorder(null);
  resetUpdatePage();
});

function expectButton(button: HTMLButtonElement | null, expected: Shown | null): void {
  if (expected === null) {
    expect(button).toBeNull();
    return;
  }
  if (button === null) throw new TypeError(`${expected.text} has no button`);
  expect(button).toHaveTextContent(new RegExp(`^${expected.text}$`, "u"));
  expect(button).toHaveAccessibleName(expected.name);
  expect(isOff(button), "the button is off").toBe(expected.off);
}

async function expectClick(
  { state, click }: Row,
  placement: "sidebar" | "settings",
  find: () => HTMLButtonElement | null,
): Promise<void> {
  const page = await showUpdatePage(state);
  const button = find();
  if (button !== null) await userEvent.click(button, { pointerEventsCheck: 0 });
  await page.settle();
  expect(page.calls()).toEqual({
    check: click === "check" && button !== null ? 1 : 0,
    download: click === "download" ? 1 : 0,
    restart: click === "restart" ? 1 : 0,
  });
  const target = "version" in state ? { to_version: state.version } : {};
  expect(recorded).toStrictEqual(
    click === "restart"
      ? [{ name: "update_restart_pressed", properties: { placement, ...target } }]
      : [],
  );
}

describe.each(ROWS)("$row", (row) => {
  it("shows its text and button in the sidebar", async () => {
    await showUpdatePage(row.state);
    expectButton(sidebarButton(), row.sidebar);
    expect(sidebarAnnouncement().textContent).toBe(row.sidebar?.says ?? row.sidebar?.name ?? "");
  });

  it("shows its text and button in Settings", async () => {
    await showUpdatePage(row.state);
    const { text, says, button, bar } = row.settings;
    expect(settingsText().textContent).toBe(text);
    expect(settingsAnnouncement().textContent).toBe(says ?? text);
    expectButton(settingsButton(), button);
    if (button !== null) expect(settingsButton()).toHaveAttribute("title", button.name);
    if (bar === undefined) {
      expect(settingsBar()).toBeNull();
      return;
    }
    expect(settingsBar()).toHaveAccessibleName(button?.name);
    expect(settingsBar()).toHaveAttribute("aria-valuetext", text);
    expect(settingsBar()?.getAttribute("aria-valuenow")).toBe(bar === "moving" ? null : `${bar}`);
  });

  it("does the right thing on a click in the sidebar", () =>
    expectClick(row, "sidebar", sidebarButton));

  it("does the right thing on a click in Settings", () =>
    expectClick(row, "settings", settingsButton));
});
