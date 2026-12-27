import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START, type UsageActions } from "../src/state/usage-slice";
import { PrivacySection } from "../src/ui/settings/PrivacySection";
import type { UsageEventsView } from "../src/usage-events/types";
import { renderWithLanguage } from "./language-harness";

const PRIVACY_URL = "https://enduragent.icu/privacy.html";

const SHARING_ON: UsageEventsView = {
  canSend: true,
  sharing: true,
  lock: null,
  checkInOffBy: null,
};

function actions(): UsageActions {
  return {
    setSharing: vi.fn(),
  };
}

function show(view: UsageEventsView | null): UsageActions {
  const bound = actions();
  useEnduragentStore.setState({
    usage: { ...USAGE_SURFACE_START, view },
    usageActions: bound,
  });
  return bound;
}

async function renderIn(element: React.ReactElement) {
  return renderWithLanguage(<div data-testid="host">{element}</div>);
}

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  useEnduragentStore.setState({
    onboarding: READY_ONBOARDING,
    activeView: "settings",
    privacyFocusRequested: false,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useEnduragentStore.setState({
    usage: USAGE_SURFACE_START,
    usageActions: null,
    onboarding: CLOSED_ONBOARDING,
    privacyFocusRequested: false,
  });
});

describe("usage copy with the daily check-in off", () => {
  const NO_PING = "ENDURAGENT_NO_USAGE_PING=1";

  it("drops the check-in from Settings when off, locked or on", async () => {
    show({ ...SHARING_ON, sharing: false, checkInOffBy: NO_PING });
    const off = await renderIn(<PrivacySection />);
    let section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveTextContent(`Off. The daily check-in is off too (${NO_PING}).`);
    expect(within(section).getByText(NO_PING)).toHaveClass("font-mono");
    expect(section).not.toHaveTextContent("check-in with the app version");
    off.unmount();

    show({
      ...SHARING_ON,
      lock: { kind: "variable", variable: "DO_NOT_TRACK=1" },
      checkInOffBy: NO_PING,
    });
    const locked = await renderIn(<PrivacySection />);
    section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveTextContent(
      `Off because DO_NOT_TRACK=1 is set on this computer. The daily check-in is off too (${NO_PING}). Change it outside Enduragent.`,
    );
    expect(within(section).getByText("DO_NOT_TRACK=1")).toHaveClass("font-mono");
    expect(within(section).getByText(NO_PING)).toHaveClass("font-mono");
    expect(section).not.toHaveTextContent("still sent");
    locked.unmount();

    show({ ...SHARING_ON, checkInOffBy: NO_PING });
    await renderIn(<PrivacySection />);
    section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveTextContent("Anonymous counts that show us what to improve.");
    expect(section).not.toHaveTextContent("check-in");
  });
});

describe("settings privacy section", () => {
  it("shows the switch on with what is sent and never sent", async () => {
    const bound = show(SHARING_ON);
    const user = userEvent.setup();
    await renderIn(<PrivacySection />);
    expect(screen.getByRole("heading", { level: 2, name: "Privacy" })).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveAttribute("data-state", "on");
    expect(section).toHaveTextContent("Anonymous counts that show us what to improve.");
    const sent = within(section).getByRole("heading", { name: "What we send" }).parentElement;
    const never = within(section).getByRole("heading", { name: "Never sent" }).parentElement;
    expect(
      within(sent as HTMLElement)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "When the app opens or updates, and which pages you open",
      "Which buttons, links and switches you press, never their text or what you type",
      expect.stringContaining("Setup card"),
      "What comes of it, such as a finished sign-in, sync or export, or a changed setting",
      expect.stringContaining("The step of making a new Plan"),
      expect.stringContaining("You accepted your usual week"),
      expect.stringContaining("Life happened"),
      expect.stringContaining("Telegram bot"),
      expect.stringContaining("message"),
      expect.stringContaining("reply"),
      expect.stringContaining("free"),
      "Which error or notice the app shows, never its text",
      "When you open or send feedback, with an ID that links your note to this usage data",
      "Once a day: your settings, such as language and units, and whether you have a Plan or rides",
      "With each one: random install and session IDs, the app and OS versions, your chip type and country",
      expect.stringContaining("check-in"),
    ]);
    expect(sent).toHaveTextContent(
      "When you use Life happened on today's workout (only 45 min, can't ride, or tired or sick), undo it, or start or end Keep it easy early; never the workout or its duration",
    );
    expect(sent).toHaveTextContent(
      "The step of making a new Plan you reached: goal, week, limits, or draft",
    );
    expect(sent).toHaveTextContent(
      "You accepted your usual week, and where it came from: history, preference, preset, or athlete",
    );
    expect(sent).toHaveTextContent(
      "When you connect, pair or remove a Telegram bot, when a chat with it starts, and which bot commands you use, never what you type after them",
    );
    expect(within(never as HTMLElement).getAllByRole("listitem")).toHaveLength(5);
    expect(never).toHaveTextContent("Your name or email. There is no Enduragent account.");
    expect(section).toHaveTextContent(
      "Your country comes from your IP address. Our server reads it, then deletes the IP. It goes through our server to PostHog, in the US. The switch also covers the Telegram bot this app runs.",
    );
    expect(
      within(section).getByRole("link", { name: "Full list on the privacy page" }),
    ).toHaveAttribute("href", PRIVACY_URL);
    expect(section).not.toHaveTextContent("Crash reports");

    const toggle = within(section).getByRole("switch", { name: "Share usage data" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(bound.setSharing).toHaveBeenCalledWith(false);
  });

  it("focuses and scrolls the Privacy heading and clears the focus request when opened from the Setup card", async () => {
    const originalScrollIntoView = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollIntoView",
    );
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    try {
      show(SHARING_ON);
      useEnduragentStore.setState({ privacyFocusRequested: true });
      await renderIn(<PrivacySection />);
      const heading = screen.getByRole("heading", { level: 2, name: "Privacy" });
      expect(heading).toHaveAttribute("id", "settings-privacy");
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
      expect(heading).toHaveFocus();
      expect(useEnduragentStore.getState().privacyFocusRequested).toBe(false);
    } finally {
      if (originalScrollIntoView === undefined) {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      } else {
        Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView);
      }
    }
  });

  it("says what still goes out when off", async () => {
    show({ ...SHARING_ON, sharing: false });
    await renderIn(<PrivacySection />);
    const section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveAttribute("data-state", "off");
    expect(section).toHaveTextContent(
      "Off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
    );
    expect(within(section).getByRole("switch", { name: "Share usage data" })).not.toBeChecked();
  });

  it("locks the switch off and names the variable in monospace", async () => {
    const bound = show({
      ...SHARING_ON,
      lock: { kind: "variable", variable: "ENDURAGENT_TELEMETRY=0" },
    });
    const user = userEvent.setup();
    await renderIn(<PrivacySection />);
    const section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveAttribute("data-state", "managed");
    expect(section).toHaveTextContent(
      "Off because ENDURAGENT_TELEMETRY=0 is set on this computer. Only a daily check-in is still sent. Change it outside Enduragent.",
    );
    expect(within(section).getByText("ENDURAGENT_TELEMETRY=0")).toHaveClass("font-mono");
    const toggle = within(section).getByRole("switch", { name: "Share usage data" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    await user.click(toggle);
    expect(bound.setSharing).not.toHaveBeenCalled();
  });
});
