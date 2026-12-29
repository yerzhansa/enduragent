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

const USAGE_ON_LINE =
  "Anonymous data about how you use the app, such as screens, buttons, settings and your AI model.";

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
    expect(section).toHaveTextContent(USAGE_ON_LINE);
    expect(section).not.toHaveTextContent("check-in");
  });
});

describe("settings privacy section", () => {
  it.each<[string, UsageEventsView | null, string]>([
    ["loading", null, USAGE_ON_LINE],
    ["on", SHARING_ON, USAGE_ON_LINE],
    [
      "off",
      { ...SHARING_ON, sharing: false },
      "Off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
    ],
    [
      "turned off outside the app",
      { ...SHARING_ON, lock: { kind: "variable", variable: "DO_NOT_TRACK=1" } },
      "Off because DO_NOT_TRACK=1 is set on this computer. Only a daily check-in is still sent. Change it outside Enduragent.",
    ],
  ])("reads the line under the switch to a screen reader when %s", async (_, view, line) => {
    show(view);
    await renderIn(<PrivacySection />);
    expect(screen.getByRole("switch", { name: "Share usage data" })).toHaveAccessibleDescription(
      line,
    );
  });

  it("shows the switch on with one line for what is never sent and no lists", async () => {
    const bound = show(SHARING_ON);
    const user = userEvent.setup();
    await renderIn(<PrivacySection />);
    expect(screen.getByRole("heading", { level: 2, name: "Privacy" })).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveAttribute("data-state", "on");
    expect(section).toHaveTextContent(USAGE_ON_LINE);
    expect(within(section).queryByRole("heading", { name: "What we send" })).toBeNull();
    expect(within(section).queryByRole("heading", { name: "Never sent" })).toBeNull();
    expect(within(section).queryAllByRole("listitem")).toEqual([]);
    expect(section.querySelector("[data-privacy-never]")).toHaveTextContent(
      "Usage data never includes ride data, power, heart rate, workout steps, or what you or the coach write. It never includes API keys, sign-in tokens, passwords, your name or your email.",
    );
    expect(section).not.toHaveTextContent("There is no Enduragent account");
    expect(section).toHaveTextContent(
      "Your country comes from your IP address. Our server reads it, then deletes the IP. It goes through our server to PostHog, in the US. The switch also covers the Telegram bot this app runs.",
    );
    expect(within(section).getByRole("link", { name: "What we send" })).toHaveAttribute(
      "href",
      PRIVACY_URL,
    );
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
