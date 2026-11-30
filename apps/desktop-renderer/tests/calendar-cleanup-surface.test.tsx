import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APPROVE_SHEET_CLOSED, type ApproveSheetState } from "../src/calendar/approve-controller";
import { CLEANUP_BANNER_HIDDEN, type CleanupBannerState } from "../src/calendar/cleanup-controller";
import { CALENDAR_START } from "../src/calendar/controller";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { calendarRead, plan, week, workout } from "./calendar-fixture";

const MONDAY = 19980105;
const AT_1_12_PM = new Date(1998, 0, 7, 13, 12).getTime();

function read(planned = true) {
  if (!planned) return calendarRead(19980107, null);
  return calendarRead(
    19980107,
    plan(
      MONDAY,
      [
        week(1, MONDAY, { status: { kind: "due" } }),
        week(2, 19980112, { status: { kind: "due" } }),
      ],
      [workout(1, 19980108, { copy: { kind: "plan-only" } })],
    ),
  );
}

function show(
  cleanup: CleanupBannerState,
  sheet: ApproveSheetState = APPROVE_SHEET_CLOSED,
  planned = true,
) {
  const retry = vi.fn();
  act(() => {
    useEnduragentStore.setState({
      calendar: {
        kind: "ready",
        read: read(planned),
        range: { firstRowStart: MONDAY, rowCount: 3 },
        refresh: "idle",
      },
      calendarApproval: sheet,
      calendarCleanup: cleanup,
      calendarCleanupActions: { retry, windowShown: vi.fn() },
    });
  });
  render(<CalendarView />);
  return { retry };
}

function banner() {
  const found = document.querySelector<HTMLElement>("[data-cleanup-banner]");
  if (found === null) throw new TypeError("The cleanup banner is not shown");
  return found;
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      calendarApproval: APPROVE_SHEET_CLOSED,
      calendarCleanup: CLEANUP_BANNER_HIDDEN,
      calendarCleanupActions: null,
    });
  });
});

describe("the old Plan's cleanup banner", () => {
  it("says how many workouts could not come off, when, and that intervals.icu refused", async () => {
    const user = userEvent.setup();
    const { retry } = show({
      kind: "failed",
      closed: "replaced",
      left: 3,
      failedAtMs: AT_1_12_PM,
      reason: "refused",
    });
    const status = within(banner()).getByRole("status");
    expect(status).toHaveTextContent(
      "Your new Plan isn’t on intervals.icu yet. 3 workouts from your old Plan couldn’t be removed at 1:12 PM: intervals.icu refused the change. Nothing from your new Plan was sent.",
      { normalizeWhitespace: true },
    );
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(within(status).getByText("Your new Plan isn’t on intervals.icu yet.").tagName).toBe(
      "STRONG",
    );
    await user.click(within(banner()).getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("uses the singular for one workout and says when intervals.icu did not answer", () => {
    show({
      kind: "failed",
      closed: "replaced",
      left: 1,
      failedAtMs: AT_1_12_PM,
      reason: "no-answer",
    });
    expect(within(banner()).getByRole("status")).toHaveTextContent(
      "Your new Plan isn’t on intervals.icu yet. 1 workout from your old Plan couldn’t be removed at 1:12 PM: intervals.icu did not answer. Nothing from your new Plan was sent.",
    );
  });

  it.each([
    ["refused", 1, "1 workout", "intervals.icu refused the change"],
    ["no-answer", 4, "4 workouts", "intervals.icu did not answer"],
  ] as const)("words the %s reason for %i", (reason, left, count, why) => {
    show({ kind: "failed", closed: "replaced", left, failedAtMs: AT_1_12_PM, reason });
    expect(within(banner()).getByRole("status")).toHaveTextContent(
      `Your new Plan isn’t on intervals.icu yet. ${count} from your old Plan couldn’t be removed at 1:12 PM: ${why}. Nothing from your new Plan was sent.`,
    );
  });

  it.each([
    [1, "1 workout"],
    [3, "3 workouts"],
  ] as const)("names no reason when the app does not know one, for %i", (left, count) => {
    show({ kind: "failed", closed: "replaced", left, failedAtMs: AT_1_12_PM, reason: null });
    expect(within(banner()).getByRole("status")).toHaveTextContent(
      `Your new Plan isn’t on intervals.icu yet. ${count} from your old Plan couldn’t be removed at 1:12 PM. Nothing from your new Plan was sent.`,
    );
  });

  it.each([
    [
      3,
      "refused",
      "3 workouts from your ended Plan are still on intervals.icu.",
      "They couldn’t be removed at 1:12 PM: intervals.icu refused the change.",
    ],
    [
      1,
      "no-answer",
      "1 workout from your ended Plan is still on intervals.icu.",
      "It couldn’t be removed at 1:12 PM: intervals.icu did not answer.",
    ],
    [
      2,
      null,
      "2 workouts from your ended Plan are still on intervals.icu.",
      "They couldn’t be removed at 1:12 PM.",
    ],
  ] as const)(
    "words an ended Plan's cleanup over the Calendar with no Plan, for %i and %s",
    async (left, reason, lead, detail) => {
      const user = userEvent.setup();
      const { retry } = show(
        { kind: "failed", closed: "ended", left, failedAtMs: AT_1_12_PM, reason },
        APPROVE_SHEET_CLOSED,
        false,
      );
      const status = within(banner()).getByRole("status");
      expect(status).toHaveTextContent(`${lead} ${detail}`, { normalizeWhitespace: true });
      expect(within(status).getByText(lead).tagName).toBe("STRONG");
      expect(status).not.toHaveTextContent(/new Plan/u);
      expect(screen.getByRole("heading", { name: "No Plan yet" })).toBeVisible();
      expect(within(banner()).getByRole("link", { name: "Open intervals.icu" })).toBeVisible();
      await user.click(within(banner()).getByRole("button", { name: "Retry" }));
      expect(retry).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      "replaced",
      "no-answer",
      "Your new Plan isn’t on intervals.icu yet. Your old Plan’s workouts couldn’t be checked at 1:12 PM: intervals.icu did not answer. Nothing from your new Plan was sent.",
    ],
    [
      "replaced",
      null,
      "Your new Plan isn’t on intervals.icu yet. Your old Plan’s workouts couldn’t be checked at 1:12 PM. Nothing from your new Plan was sent.",
    ],
    [
      "ended",
      "refused",
      "Your ended Plan’s workouts may still be on intervals.icu. They couldn’t be checked at 1:12 PM: intervals.icu refused the change.",
    ],
  ] as const)(
    "never says 0 workouts: a %s Plan's cleanup that could not check intervals.icu, for %s",
    (closed, reason, text) => {
      show(
        { kind: "failed", closed, left: 0, failedAtMs: AT_1_12_PM, reason },
        APPROVE_SHEET_CLOSED,
        closed === "replaced",
      );
      expect(within(banner()).getByRole("status")).toHaveTextContent(text);
      expect(within(banner()).getByRole("status")).not.toHaveTextContent(/\b0 workouts?\b/u);
    },
  );

  it("keeps an ended Plan's lead while Retry removes what is left", () => {
    show(
      { kind: "retrying", closed: "ended", left: 3, step: { kind: "removing", count: 3 } },
      APPROVE_SHEET_CLOSED,
      false,
    );
    expect(within(banner()).getByRole("status")).toHaveTextContent(
      "3 workouts from your ended Plan are still on intervals.icu. Removing 3 workouts from intervals.icu…",
    );
  });

  it("leaves the slot to the replacement waiting for Approve, so two such banners never show", () => {
    const waiting = calendarRead(
      19980107,
      plan(
        MONDAY,
        [week(1, MONDAY, { status: { kind: "waiting-for-first-approve" } })],
        [workout(1, 19980108, { copy: { kind: "plan-only" } })],
      ),
    );
    act(() => {
      useEnduragentStore.setState({
        calendar: {
          kind: "ready",
          read: {
            ...waiting,
            replacing: {
              planName: "Old Plan",
              cleanup: "held",
              removes: [
                { planWorkoutId: "old-1", name: "Old ride", dateKey: 19980109, durationS: 3_600 },
              ],
              staysToday: [],
              athleteChanges: [],
            },
          },
          range: { firstRowStart: MONDAY, rowCount: 3 },
          refresh: "idle",
        },
        calendarApproval: APPROVE_SHEET_CLOSED,
        calendarCleanup: {
          kind: "failed",
          closed: "replaced",
          left: 3,
          failedAtMs: AT_1_12_PM,
          reason: "refused",
        },
        calendarCleanupActions: { retry: vi.fn(), windowShown: vi.fn() },
      });
    });
    render(<CalendarView />);
    expect(
      screen.getAllByText(/^Your new Plan (isn’t|is not) on intervals\.icu yet\.$/u),
    ).toHaveLength(1);
    expect(document.querySelector("[data-cleanup-banner]")).toBeNull();
  });

  it("opens the athlete's intervals.icu calendar through an external link", () => {
    show({
      kind: "failed",
      closed: "replaced",
      left: 2,
      failedAtMs: AT_1_12_PM,
      reason: "refused",
    });
    const link = within(banner()).getByRole("link", { name: "Open intervals.icu" });
    expect(link).toHaveAttribute("href", "https://intervals.icu/calendar");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([
    [{ kind: "removing", count: 3 }, "Removing 3 workouts from intervals.icu…"],
    [{ kind: "removing", count: 1 }, "Removing 1 workout from intervals.icu…"],
    [{ kind: "checking", count: 3 }, "Checking they are gone…"],
    [{ kind: "checking", count: 1 }, "Checking it is gone…"],
    [{ kind: "sending", count: 4 }, "Sending 4 workouts to intervals.icu…"],
  ] as const)("says each step while Retry runs, with Retry off: %o", (step, line) => {
    show({ kind: "retrying", closed: "replaced", left: step.count, step });
    expect(within(banner()).getByRole("status")).toHaveTextContent(
      `Your new Plan isn’t on intervals.icu yet. ${line}`,
    );
    expect(within(banner()).getByRole("button", { name: "Retry" })).toBeDisabled();
    expect(within(banner()).getByRole("link", { name: "Open intervals.icu" })).toBeVisible();
  });

  it("waits behind the Approve sheet and is gone when nothing is stuck", () => {
    show(
      { kind: "failed", closed: "replaced", left: 3, failedAtMs: AT_1_12_PM, reason: "refused" },
      { kind: "remove-failed", scope: { kind: "first-weeks" }, weeks: [1, 2], removing: 3 },
    );
    expect(document.querySelector("[data-cleanup-banner]")).toBeNull();
    act(() => {
      useEnduragentStore.setState({ calendarApproval: APPROVE_SHEET_CLOSED });
    });
    expect(banner()).toBeVisible();
    act(() => {
      useEnduragentStore.setState({ calendarCleanup: CLEANUP_BANNER_HIDDEN });
    });
    expect(document.querySelector("[data-cleanup-banner]")).toBeNull();
    expect(screen.queryByText(/couldn’t be removed/u)).toBeNull();
  });
});
