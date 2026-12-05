import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrashBoundary } from "../src/app/CrashBoundary";
import { CRASH_CARD_SENT_MS } from "../src/crash/crash-report-controller";
import { CrashReportCard } from "../src/ui/chat/CrashReportCard";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { UsageNoticeCard } from "../src/ui/usage/UsageNoticeCard";
import type { UsageEventsView } from "../src/usage-events/types";
import { renderLocalized } from "./language-harness";

const ERROR_PREVIEW: DesktopCrashReportPreview = {
  kind: "error",
  errorType: "TypeError",
  where: "at renderWeek (app:///renderer/assets/calendar.js:12:3)",
  appVersion: "0.9.1",
  os: "macOS 15",
  time: "1999-03-01T08:00:00.000Z",
};

const NATIVE_PREVIEW: DesktopCrashReportPreview = {
  kind: "native",
  errorType: "Native crash",
  where: "",
  appVersion: "0.9.0",
  os: "macOS 15",
  time: null,
};

function crashBridge() {
  return {
    prepareCrashReport: vi.fn(
      async (_input: { readonly errorType: string; readonly stack: string }) => ({
        preview: ERROR_PREVIEW,
        canSend: true,
      }),
    ),
    sendCrashReport: vi.fn(async (): Promise<"sent" | "failed"> => "sent"),
    copyCrashReport: vi.fn(async (_text: string) => true),
    restartAfterCrash: vi.fn(async () => {}),
    savedCrashReports: vi.fn(async () => ({
      reports: [] as readonly DesktopCrashReportPreview[],
    })),
    sendSavedCrashReports: vi.fn(async (): Promise<"sent" | "failed"> => "sent"),
    dismissSavedCrashReports: vi.fn(async () => {}),
  };
}

function bridge(overrides: Partial<ReturnType<typeof crashBridge>> = {}) {
  const auth = { ...crashBridge(), ...overrides };
  vi.stubGlobal("enduragentAuth", auth);
  return auth;
}

function Broken(): never {
  const error = new TypeError("my chat about the 4x8 threshold ride");
  error.stack = [
    "TypeError: my chat about the 4x8 threshold ride",
    "    at renderWeek (enduragent://app/assets/calendar.js:12:3)",
  ].join("\n");
  throw error;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("crash error page (board 3)", () => {
  it("replaces a window that hit an error and passes on no message", async () => {
    const auth = bridge();
    renderLocalized(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
    expect(screen.getByText(/This window stopped working\./u)).toBeVisible();
    expect(screen.getByRole("button", { name: "Restart Enduragent" })).toBeEnabled();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send crash report" })).toBeEnabled(),
    );
    expect(screen.getByText("Nothing is sent unless you click Send crash report.")).toBeVisible();
    expect(auth.prepareCrashReport).toHaveBeenCalledWith({
      errorType: "TypeError",
      stack: "    at renderWeek (enduragent://app/assets/calendar.js:12:3)",
    });
    expect(JSON.stringify(auth.prepareCrashReport.mock.calls)).not.toContain("threshold");
    expect(auth.sendCrashReport).not.toHaveBeenCalled();

    const preview = screen.getByRole("region", { name: "What's in the report" });
    expect(within(preview).getByText("TypeError")).toBeVisible();
    expect(within(preview).getByText(ERROR_PREVIEW.where)).toBeVisible();
    expect(within(preview).getByText("0.9.1")).toBeVisible();
    expect(within(preview).getByText("macOS 15")).toBeVisible();
    expect(
      within(preview).getByText(/Not in the report: the error message, your chat text/u),
    ).toBeVisible();
  });

  it("sends only on the click and thanks the athlete", async () => {
    let finish: (value: "sent") => void = () => {};
    const auth = bridge({
      sendCrashReport: vi.fn(() => new Promise<"sent">((resolve) => (finish = resolve))),
    });
    renderLocalized(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    const send = await screen.findByRole("button", { name: "Send crash report" });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    const sending = screen.getByRole("button", { name: "Sending…" });
    expect(sending).toBeDisabled();
    expect(sending).toHaveAttribute("aria-busy", "true");
    await act(async () => finish("sent"));
    expect(screen.getByRole("button", { name: "Report sent" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Thank you. It helps us fix this.");
    expect(auth.sendCrashReport).toHaveBeenCalledOnce();
  });

  it("offers Try again after a failed send, copies the fields, and restarts", async () => {
    const auth = bridge({ sendCrashReport: vi.fn(async () => "failed" as const) });
    renderLocalized(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    const send = await screen.findByRole("button", { name: "Send crash report" });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't send the report. Check your connection and try again.",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    const copied = auth.copyCrashReport.mock.calls[0]?.[0] as string;
    expect(copied.split("\n").slice(0, 4)).toEqual([
      "Error type: TypeError",
      "Where it happened:",
      ERROR_PREVIEW.where,
      "App version: 0.9.1",
    ]);
    expect(copied).toContain("OS: macOS 15");

    await userEvent.click(screen.getByRole("button", { name: "Restart Enduragent" }));
    expect(auth.restartAfterCrash).toHaveBeenCalledOnce();
  });
});

describe("crash surfaces without a way to send", () => {
  it("keeps Restart and the preview but offers no Send on a build with no Sentry address", async () => {
    const auth = bridge({
      prepareCrashReport: vi.fn(async () => ({ preview: ERROR_PREVIEW, canSend: false })),
    });
    renderLocalized(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    expect(await screen.findByRole("region", { name: "What's in the report" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Restart Enduragent" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Send crash report" })).toBeNull();
    expect(screen.queryByText("Nothing is sent unless you click Send crash report.")).toBeNull();
    expect(auth.sendCrashReport).not.toHaveBeenCalled();
  });

  it("shows no Send or consent line until main says the build can send", async () => {
    bridge({ prepareCrashReport: vi.fn(() => new Promise<never>(() => undefined)) });
    renderLocalized(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    expect(screen.getByRole("button", { name: "Restart Enduragent" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Send crash report" })).toBeNull();
    expect(screen.queryByText("Nothing is sent unless you click Send crash report.")).toBeNull();
  });

  it("still shows the error page, and no card, when the bridge has no crash methods", async () => {
    vi.stubGlobal("enduragentAuth", {});
    renderLocalized(
      <>
        <CrashReportCard />
        <CrashBoundary>
          <Broken />
        </CrashBoundary>
      </>,
    );
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Restart Enduragent" })).toBeEnabled();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Send crash report" })).toBeNull(),
    );
    expect(document.querySelector("[data-crash-card]")).toBeNull();
  });
});

describe("next-launch crash card (board 4)", () => {
  it("shows nothing when no crash was saved", async () => {
    const auth = bridge();
    const { container } = renderLocalized(<CrashReportCard />);
    await waitFor(() => expect(auth.savedCrashReports).toHaveBeenCalledOnce());
    expect(container).toBeEmptyDOMElement();
  });

  it("asks once, previews the report and sends it on the click", async () => {
    const auth = bridge({
      savedCrashReports: vi.fn(async () => ({ reports: [NATIVE_PREVIEW] })),
    });
    renderLocalized(<CrashReportCard />);
    const title = await screen.findByRole("heading", {
      name: "Enduragent closed unexpectedly last time",
    });
    expect(title).toBeVisible();
    expect(
      screen.getByText("Send a crash report to help us fix it? It has no chat text."),
    ).toBeVisible();
    const toggle = screen.getByRole("button", { name: "What's in it" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Native crash")).toBeVisible();
    expect(screen.getByText(/The app itself stopped/u)).toBeVisible();
    expect(auth.sendSavedCrashReports).not.toHaveBeenCalled();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText("Report sent. Thank you.")).toBeVisible();
    expect(auth.sendSavedCrashReports).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(CRASH_CARD_SENT_MS));
    await waitFor(() => expect(screen.queryByText("Report sent. Thank you.")).toBeNull());
  });

  it("counts several reports and keeps a quiet line when sending fails", async () => {
    bridge({
      savedCrashReports: vi.fn(async () => ({ reports: [ERROR_PREVIEW, NATIVE_PREVIEW] })),
      sendSavedCrashReports: vi.fn(async () => "failed" as const),
    });
    renderLocalized(<CrashReportCard />);
    expect(
      await screen.findByRole("heading", { name: "Enduragent closed unexpectedly 2 times" }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Send 2 reports" }));
    expect(await screen.findByText("Couldn't send. We'll ask again next time.")).toBeVisible();
  });

  it("deletes the reports on Don't send", async () => {
    const auth = bridge({
      savedCrashReports: vi.fn(async () => ({ reports: [NATIVE_PREVIEW] })),
    });
    const { container } = renderLocalized(<CrashReportCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Don't send" }));
    expect(auth.dismissSavedCrashReports).toHaveBeenCalledOnce();
    expect(auth.sendSavedCrashReports).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("waits behind the usage notice in the composer slot and shows once it is answered", async () => {
    const pending: UsageEventsView = {
      canSend: true,
      sharing: true,
      noticePending: true,
      noticeAcknowledged: false,
      lock: null,
      checkInOffBy: null,
    };
    useEnduragentStore.setState({
      onboarding: READY_ONBOARDING,
      activeView: "chat",
      usage: { ...USAGE_SURFACE_START, view: pending },
      usageActions: {
        acknowledge: vi.fn(),
        turnOffFromNotice: vi.fn(),
        undoTurnOff: vi.fn(),
        setSetupSharing: vi.fn(),
        setSharing: vi.fn(),
        noticeShown: vi.fn(),
      },
    });
    const auth = bridge({
      savedCrashReports: vi.fn(async () => ({ reports: [NATIVE_PREVIEW] })),
    });
    try {
      renderLocalized(
        <div className="composer-adjacent">
          <UsageNoticeCard placement="composer" />
          <CrashReportCard />
        </div>,
      );
      await waitFor(() => expect(auth.savedCrashReports).toHaveBeenCalledOnce());
      await act(async () => {});
      expect(
        screen.getByRole("region", { name: "Enduragent now sends anonymous usage data" }),
      ).toBeVisible();
      expect(screen.queryByRole("heading", { name: /closed unexpectedly/u })).toBeNull();

      act(() => {
        useEnduragentStore.setState({
          usage: {
            ...USAGE_SURFACE_START,
            view: { ...pending, noticePending: false, noticeAcknowledged: true },
          },
        });
      });
      expect(
        screen.queryByRole("region", { name: "Enduragent now sends anonymous usage data" }),
      ).toBeNull();
      expect(
        screen.getByRole("heading", { name: "Enduragent closed unexpectedly last time" }),
      ).toBeVisible();
      expect(auth.sendSavedCrashReports).not.toHaveBeenCalled();
    } finally {
      useEnduragentStore.setState({
        usage: USAGE_SURFACE_START,
        usageActions: null,
        onboarding: CLOSED_ONBOARDING,
      });
    }
  });
});
