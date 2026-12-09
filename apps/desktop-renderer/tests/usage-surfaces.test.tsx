import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START, type UsageActions } from "../src/state/usage-slice";
import { PrivacySection } from "../src/ui/settings/PrivacySection";
import { SetupUsageNotice } from "../src/ui/usage/SetupUsageNotice";
import { UsageNoticeCard } from "../src/ui/usage/UsageNoticeCard";
import type { UsageEventsView } from "../src/usage-events/types";
import { renderWithLanguage } from "./language-harness";

const PRIVACY_URL = "https://enduragent.icu/privacy.html";

const PENDING: UsageEventsView = {
  canSend: true,
  sharing: true,
  noticePending: true,
  noticeAcknowledged: false,
  lock: null,
  checkInOffBy: null,
};
const ANSWERED: UsageEventsView = { ...PENDING, noticePending: false, noticeAcknowledged: true };

function actions(): UsageActions {
  return {
    acknowledge: vi.fn(),
    turnOffFromNotice: vi.fn(),
    undoTurnOff: vi.fn(),
    setSetupSharing: vi.fn(),
    setSharing: vi.fn(),
    noticeShown: vi.fn(),
  };
}

function show(view: UsageEventsView | null, extra: { undoVisible?: boolean } = {}): UsageActions {
  const bound = actions();
  useEnduragentStore.setState({
    usage: { ...USAGE_SURFACE_START, view, undoVisible: extra.undoVisible ?? false },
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
  useEnduragentStore.setState({ onboarding: READY_ONBOARDING, activeView: "chat" });
});

afterEach(() => {
  vi.restoreAllMocks();
  useEnduragentStore.setState({
    usage: USAGE_SURFACE_START,
    usageActions: null,
    onboarding: CLOSED_ONBOARDING,
  });
});

describe("setup usage notice", () => {
  it("says what is sent, links the details and turns sharing off without answering", async () => {
    const bound = show(PENDING);
    const user = userEvent.setup();
    await renderIn(<SetupUsageNotice />);
    const notice = screen.getByRole("status");
    expect(notice).toHaveAttribute("data-state", "on");
    expect(notice).toHaveTextContent(
      "Enduragent sends anonymous usage data, like which pages you open, so we can see what to improve. It never sends your messages, Plan, rides or keys. What we send · Turn off · You can change this any time in Settings › Privacy.",
    );
    const details = within(notice).getByRole("link", { name: "What we send" });
    expect(details).toHaveAttribute("href", PRIVACY_URL);
    expect(details).toHaveAttribute("target", "_blank");
    await user.click(within(notice).getByRole("button", { name: "Turn off" }));
    expect(bound.setSetupSharing).toHaveBeenCalledWith(false);
    expect(bound.acknowledge).not.toHaveBeenCalled();
  });

  it("shows the off line with Turn back on", async () => {
    const bound = show({ ...PENDING, sharing: false });
    const user = userEvent.setup();
    await renderIn(<SetupUsageNotice />);
    const notice = screen.getByRole("status");
    expect(notice).toHaveAttribute("data-state", "off");
    expect(notice).toHaveTextContent(
      "Usage data is off. Only a daily check-in is still sent: the app version, your OS and a random ID. Turn back on",
    );
    await user.click(within(notice).getByRole("button", { name: "Turn back on" }));
    expect(bound.setSetupSharing).toHaveBeenCalledWith(true);
  });

  it("names the variable that keeps it off and offers no switch", async () => {
    show({
      ...PENDING,
      noticePending: false,
      lock: { kind: "variable", variable: "DO_NOT_TRACK=1" },
    });
    await renderIn(<SetupUsageNotice />);
    const notice = screen.getByRole("status");
    expect(notice).toHaveAttribute("data-state", "managed");
    expect(notice).toHaveTextContent(
      "Usage data is off because DO_NOT_TRACK=1 is set on this computer. What we send",
    );
    expect(within(notice).queryByRole("button")).toBeNull();
  });

  it("stays hidden once answered or when this build cannot send", async () => {
    show(ANSWERED);
    await renderIn(<SetupUsageNotice />);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => {
      show({ ...PENDING, canSend: false, noticePending: false });
    });
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("usage notice card", () => {
  it("tells main it was shown, and offers What we send, Turn off and OK", async () => {
    const bound = show(PENDING);
    const user = userEvent.setup();
    await renderIn(<UsageNoticeCard placement="composer" />);
    const card = screen.getByRole("region", {
      name: "Enduragent now sends anonymous usage data",
    });
    expect(bound.noticeShown).toHaveBeenCalled();
    expect(card).toHaveTextContent(
      "Like which pages you open, so we can see what to improve. Never your messages, Plan, rides or keys.",
    );
    expect(card).toHaveTextContent("Change it any time in Settings › Privacy.");
    expect(within(card).getByRole("link", { name: "What we send" })).toHaveAttribute(
      "href",
      PRIVACY_URL,
    );
    await user.click(within(card).getByRole("button", { name: "Turn off" }));
    expect(bound.turnOffFromNotice).toHaveBeenCalledOnce();
    await user.click(within(card).getByRole("button", { name: "OK" }));
    expect(bound.acknowledge).toHaveBeenCalledOnce();
  });

  it("shows Undo after Turn off", async () => {
    const bound = show({ ...ANSWERED, sharing: false }, { undoVisible: true });
    const user = userEvent.setup();
    await renderIn(<UsageNoticeCard placement="page" />);
    const undo = screen.getByRole("status");
    expect(undo).toHaveTextContent(
      "Usage data is off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
    );
    expect(bound.noticeShown).not.toHaveBeenCalled();
    await user.click(within(undo).getByRole("button", { name: "Undo" }));
    expect(bound.undoTurnOff).toHaveBeenCalledOnce();
  });

  it("waits for the setup status to load and disappears once answered", async () => {
    useEnduragentStore.setState({ onboarding: CLOSED_ONBOARDING });
    const bound = show(PENDING);
    await renderIn(<UsageNoticeCard placement="composer" />);
    expect(screen.queryByRole("region")).toBeNull();
    expect(bound.noticeShown).not.toHaveBeenCalled();
    act(() => {
      useEnduragentStore.setState({
        onboarding: {
          ...CLOSED_ONBOARDING,
          initialized: true,
          loading: false,
          loadUnavailable: true,
        },
      });
    });
    expect(screen.queryByRole("region")).toBeNull();
    expect(bound.noticeShown).not.toHaveBeenCalled();
    act(() => {
      useEnduragentStore.setState({
        onboarding: { ...READY_ONBOARDING, readiness: { provider: false, trainingData: false } },
      });
    });
    expect(screen.getByRole("region")).toBeInTheDocument();
    act(() => {
      useEnduragentStore.setState({ usage: { ...USAGE_SURFACE_START, view: ANSWERED } });
    });
    expect(screen.queryByRole("region")).toBeNull();
  });
});

describe("usage copy with the daily check-in off", () => {
  const NO_PING = "ENDURAGENT_NO_USAGE_PING=1";

  it("never claims a check-in in the setup off line or the Undo line", async () => {
    show({ ...PENDING, sharing: false, checkInOffBy: NO_PING });
    const setup = await renderIn(<SetupUsageNotice />);
    expect(screen.getByRole("status")).toHaveTextContent(
      `Usage data is off. The daily check-in is off too (${NO_PING}). Turn back on`,
    );
    setup.unmount();

    show({ ...ANSWERED, sharing: false, checkInOffBy: NO_PING }, { undoVisible: true });
    await renderIn(<UsageNoticeCard placement="composer" />);
    const undo = screen.getByRole("status");
    expect(undo).toHaveTextContent(
      `Usage data is off. The daily check-in is off too (${NO_PING}).`,
    );
    expect(undo).not.toHaveTextContent("still sent");
  });

  it("drops the check-in from Settings when off, locked or on", async () => {
    show({ ...ANSWERED, sharing: false, checkInOffBy: NO_PING });
    const off = await renderIn(<PrivacySection />);
    let section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveTextContent(`Off. The daily check-in is off too (${NO_PING}).`);
    expect(within(section).getByText(NO_PING)).toHaveClass("font-mono");
    expect(section).not.toHaveTextContent("check-in with the app version");
    off.unmount();

    show({
      ...ANSWERED,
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

    show({ ...ANSWERED, checkInOffBy: NO_PING });
    await renderIn(<PrivacySection />);
    section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveTextContent("Anonymous counts that show us what to improve.");
    expect(section).not.toHaveTextContent("check-in");
  });
});

describe("settings privacy section", () => {
  it("shows the switch on with what is sent and never sent", async () => {
    const bound = show(ANSWERED);
    const user = userEvent.setup();
    await renderIn(<PrivacySection />);
    expect(screen.getByRole("heading", { level: 2, name: "Privacy" })).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "Privacy" });
    expect(section).toHaveAttribute("data-state", "on");
    expect(section).toHaveTextContent("Anonymous counts that show us what to improve.");
    const sent = within(section).getByRole("heading", { name: "What we send" }).parentElement;
    const never = within(section).getByRole("heading", { name: "Never sent" }).parentElement;
    expect(within(sent as HTMLElement).getAllByRole("listitem")).toHaveLength(11);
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

  it("says what still goes out when off", async () => {
    show({ ...ANSWERED, sharing: false });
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
      ...ANSWERED,
      noticeAcknowledged: false,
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
