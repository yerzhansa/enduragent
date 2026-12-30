import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopPlatformProjection } from "../../desktop/src/main/platform-copy";
import { Shell } from "../src/app/Shell";
import { loadSettingsView } from "../src/app/views";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import type { DesktopUpdatePendingAction, DesktopUpdateState } from "../src/update/controller";
import { OPEN_CHAT } from "./coach-chat-harness";
import { renderWithLanguage } from "./language-harness";

const START = useEnduragentStore.getState();
const FIRST_LINE = "Restarting to install the update";
const SECOND_LINE = "This can take a few minutes, and Windows may ask you to confirm.";
const version = "0.18.0";

const SILENT: DesktopUpdateState = { status: "installing", installCall: "silent" };
const WINDOW: DesktopUpdateState = { status: "installing", installCall: "window" };

const surface = (state: DesktopUpdateState, pendingAction: DesktopUpdatePendingAction = "none") =>
  ({ state, pendingAction }) as const;

function publish(state: DesktopUpdateState, pendingAction?: DesktopUpdatePendingAction): void {
  act(() => useEnduragentStore.getState().patchSettings({ update: surface(state, pendingAction) }));
}

const page = () => document.querySelector<HTMLElement>("[data-shell]");
const line = () => screen.getByText(FIRST_LINE, { exact: false, selector: "p" });

function expectOnlyTheInstall(text: string): void {
  expect(page()).toHaveAttribute("data-shell", "installing");
  expect(document.body.textContent).toBe(text);
  expect(line()).toHaveFocus();
  expect(line().closest('[inert], [aria-hidden="true"]')).toBeNull();
}

async function showApp(
  state: DesktopUpdateState = { status: "asking-restart" },
  pendingAction?: DesktopUpdatePendingAction,
) {
  useEnduragentStore.setState({
    settings: { ...useEnduragentStore.getState().settings, update: surface(state, pendingAction) },
  });
  const onReady = vi.fn<() => void>();
  await renderWithLanguage(<Shell onReady={onReady} />);
  return { onReady };
}

beforeAll(async () => {
  await loadSettingsView();
});

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  useEnduragentStore.setState({
    activeView: "chat",
    runtimeReady: true,
    coachChat: OPEN_CHAT,
    onboarding: READY_ONBOARDING,
    onboardingStartupSettled: true,
    settings: EMPTY_SETTINGS_SURFACE,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEnduragentStore.setState(START, true);
});

describe("the whole window during a Store install", () => {
  it.each([
    ["a silent install", SILENT, FIRST_LINE],
    ["a silent install with a version", { ...SILENT, version }, FIRST_LINE],
    ["an install with a Windows window", WINDOW, `${FIRST_LINE}${SECOND_LINE}`],
    [
      "an install with a Windows window and a version",
      { ...WINDOW, version },
      `${FIRST_LINE}${SECOND_LINE}`,
    ],
  ])("shows one text and nothing else for %s", async (_name, state, text) => {
    await showApp();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    publish(state);
    expectOnlyTheInstall(text);
  });

  it("has nothing to click and no live region, only the text with the focus", async () => {
    await showApp();
    publish(WINDOW);
    const shown = page();
    expect(
      shown?.querySelectorAll(
        "button, a, input, textarea, select, [role], [aria-live], [aria-busy]",
      ),
    ).toHaveLength(0);
    expect([...(shown?.querySelectorAll("[tabindex]") ?? [])]).toEqual([line()]);
    expect(line()).toHaveAttribute("tabindex", "-1");
    expect(line()).toHaveAttribute("lang", "en");
  });

  it("takes the focus away from the text that the athlete is writing", async () => {
    await showApp();
    const box = screen.getByRole("textbox", { name: "Message your coach" });
    await userEvent.type(box, "And tomorrow");
    expect(box).toHaveFocus();
    publish(SILENT);
    expectOnlyTheInstall(FIRST_LINE);
  });

  it("closes the open Feedback dialog and keeps the focus afterwards", async () => {
    await showApp();
    await userEvent.click(screen.getByRole("button", { name: "Feedback" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    publish(WINDOW);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expectOnlyTheInstall(`${FIRST_LINE}${SECOND_LINE}`);
  });

  it("shows while a click is still waiting for its answer", async () => {
    await showApp();
    publish(SILENT, "restarting");
    expectOnlyTheInstall(FIRST_LINE);
  });

  it.each([
    ["the language question", { status: "ready", value: null }],
    ["Checking setup…", { status: "loading", value: null }],
    ["the failed language save", { status: "unavailable", value: null, saveFailed: true }],
  ] as const)("comes before %s", async (_name, language) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["xx"]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("xx");
    useEnduragentStore.setState({
      settings: { ...useEnduragentStore.getState().settings, language },
    });
    await showApp();
    expect(page()).not.toHaveAttribute("data-shell", "app");
    publish(SILENT);
    expectOnlyTheInstall(FIRST_LINE);
  });

  it("stays when another page is asked for", async () => {
    await showApp();
    publish(SILENT);
    act(() => useEnduragentStore.getState().setActiveView("settings"));
    act(() => useEnduragentStore.getState().setActiveView("calendar"));
    expectOnlyTheInstall(FIRST_LINE);
  });

  it("starts the app behind it when the window opens during the install", async () => {
    const { onReady } = await showApp(WINDOW);
    expect(onReady).toHaveBeenCalledOnce();
    expectOnlyTheInstall(`${FIRST_LINE}${SECOND_LINE}`);
  });

  it("goes away when the install did not start", async () => {
    await showApp();
    publish(WINDOW);
    publish({ status: "downloaded", notice: "not-started" });
    expect(page()).toHaveAttribute("data-shell", "app");
    expect(screen.queryByText(FIRST_LINE, { exact: false })).toBeNull();
    expect(screen.getByRole("button", { name: "Restart to update" })).toBeInTheDocument();
  });
});

describe("a window that opens before the update state is known", () => {
  it.each([
    ["the install text", SILENT, "installing"],
    ["the app", { status: "current" }, "app"],
    ["the app, also when the question failed", { status: "failed", stage: "check" }, "app"],
  ] as const)("stays empty on Windows, and then shows %s", async (_name, state, shell) => {
    vi.stubGlobal("enduragentAuth", {
      ...window.enduragentAuth,
      platform: desktopPlatformProjection("win32"),
    });
    const { onReady } = await showApp({ status: "idle" }, "hydrating");
    expect(onReady).toHaveBeenCalledOnce();
    expect(page()).toHaveAttribute("data-shell", "opening");
    expect(page()).toBeEmptyDOMElement();
    publish(state);
    expect(page()).toHaveAttribute("data-shell", shell);
  });

  it("shows the app at once on a Mac", async () => {
    await showApp({ status: "idle" }, "hydrating");
    expect(page()).toHaveAttribute("data-shell", "app");
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});

describe("a Mac install", () => {
  it("keeps the page and its text, because no install call is named", async () => {
    useEnduragentStore.setState({ activeView: "settings" });
    await showApp({ status: "downloaded", version });
    publish({ status: "installing", version });
    expect(page()).toHaveAttribute("data-shell", "app");
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    expect(document.querySelector(".update-button")).toHaveTextContent("Restarting…");
    const application = await screen.findByRole("region", { name: "Application" });
    expect(application).toHaveTextContent("Restarting to install version 0.18.0");
  });
});
