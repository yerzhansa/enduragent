import type { PlanCalendarRideReview, PlanCalendarVerdict } from "@enduragent/coach-contract";
import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { RIDE_REVIEW_NONE, type RideReviewState } from "../src/activity-review/review-controller";
import type { ActivityReviewRead } from "../src/activity-review/rides";
import type { ActivityReviewActions } from "../src/state/activity-review-slice";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { planWorkout, ride, rideId, rides } from "./activity-review-fixture";

const THRESHOLD = planWorkout(2, 19980819, "Threshold 4×8", 4_800);
const WRITTEN_AT = new Date(1998, 7, 19, 7, 58).getTime();

function actions(): ActivityReviewActions {
  return {
    openRide: vi.fn(),
    refresh: vi.fn(),
    select: vi.fn(),
    change: vi.fn(),
    otherDay: vi.fn(),
    closeChoices: vi.fn(),
    confirm: vi.fn(),
    extra: vi.fn(),
    rematch: vi.fn(),
    showInCalendar: vi.fn(),
    writeAgain: vi.fn(),
    saveNote: vi.fn(),
    askCoach: vi.fn(),
    checkNow: vi.fn(),
  };
}

function matched(): ActivityReviewRead {
  return rides([
    ride("b", 19980819, {
      name: "Threshold 4×8",
      durationS: 4_440,
      match: { kind: "confirmed", ...THRESHOLD, outcome: "done-differently", by: "you" },
    }),
  ]);
}

function kept(patch: Partial<Extract<PlanCalendarVerdict, { state: "kept" }>> = {}) {
  return {
    state: "kept" as const,
    text: "Three reps on target and the fourth stopped at 6 minutes.",
    writtenAtMs: WRITTEN_AT,
    trigger: "opened" as const,
    from: "file" as const,
    usedPlan: true,
    usedWorkoutNote: false,
    usedRideNote: false,
    marker: { kind: "current" as const },
    ...patch,
  };
}

function reviewed(
  patch: Partial<PlanCalendarRideReview> = {},
  extra: Partial<Extract<RideReviewState, { kind: "ready" }>> = {},
): RideReviewState {
  return {
    kind: "ready",
    activityId: rideId("b"),
    review: {
      activityId: rideId("b"),
      verdict: kept(),
      replies: 1,
      blocked: "none",
      fileCheckedAtMs: null,
      note: null,
      ...patch,
    },
    asking: "idle",
    note: "idle",
    ...extra,
  };
}

function show(review: RideReviewState, read = matched(), bound = actions()): ActivityReviewActions {
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read,
        selectedId: null,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      activityReviewActions: bound,
      rideReview: review,
    });
  });
  return bound;
}

function verdict(): HTMLElement {
  return screen.getByRole("region", { name: "Coach’s verdict" });
}

function typeScale(element: Element | null): readonly string[] {
  return (element?.className ?? "")
    .split(/\s+/u)
    .filter((name) => /^(?:text-(?:xs|sm|base|lg|xl)|leading-)/u.test(name));
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activeView: "chat",
      activityReview: ACTIVITY_REVIEW_START,
      activityReviewActions: null,
      rideReview: RIDE_REVIEW_NONE,
    });
  });
});

describe("the coach's verdict on Activity review", () => {
  it("shows the kept verdict with when and what it was written from, with no reply count and no Write again when nothing is new", () => {
    show(reviewed({ replies: 4 }));
    render(<ActivityReviewView />);
    const section = verdict();
    expect(within(section).getByText("Coach’s verdict")).toBeInTheDocument();
    expect(section).toHaveTextContent("Three reps on target and the fourth stopped at 6 minutes.");
    expect(
      typeScale(
        within(section).getByText("Three reps on target and the fourth stopped at 6 minutes."),
      ),
      "the verdict uses the prose type token (16/24 px) with no line-height override",
    ).toEqual(["text-base"]);
    expect(section.querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride file and your Plan$/u,
    );
    expect(section).not.toHaveTextContent(/repl|kept|asked again|first opened/u);
    expect(section.querySelector("[data-verdict-out-of-date]")).toBeNull();
    expect(within(section).queryByRole("button")).toBeNull();
  });

  it("offers Write again next to a note saved after the verdict, and writes again on request", async () => {
    const user = userEvent.setup();
    const bound = show(
      reviewed({ note: { text: "Legs heavy after Tuesday.", savedAtMs: WRITTEN_AT + 60_000 } }),
    );
    render(<ActivityReviewView />);
    const line = verdict().querySelector("[data-verdict-out-of-date]");
    expect(line).toHaveAttribute("data-verdict-out-of-date", "note-newer");
    expect(line).toHaveTextContent(
      /^Your note is newer than this verdict\.Write again \(uses your model once\)$/u,
    );
    await user.click(
      within(verdict()).getByRole("button", { name: "Write again (uses your model once)" }),
    );
    expect(bound.writeAgain).toHaveBeenCalledOnce();
  });

  it("offers nothing for a note the verdict already read, and says when it was written without the note", () => {
    show(
      reviewed({
        verdict: kept({ trigger: "asked", usedRideNote: true }),
        note: { text: "Legs heavy after Tuesday.", savedAtMs: WRITTEN_AT - 60_000 },
      }),
    );
    const view = render(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      "Written Wed 19 Aug, 7:58 AM, from your ride file, your Plan and your note",
    );
    expect(within(verdict()).queryByRole("button")).toBeNull();
    show(reviewed({ note: { text: "Legs heavy after Tuesday.", savedAtMs: WRITTEN_AT - 60_000 } }));
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-out-of-date]")).toHaveTextContent(
      "Written without your note.",
    );
    expect(
      within(verdict()).getByRole("button", { name: "Write again (uses your model once)" }),
    ).toBeVisible();
  });

  it("says which match a kept verdict was written before, with the workout's day, next to Write again", async () => {
    const user = userEvent.setup();
    const easy = planWorkout(1, 19980820, "Easy endurance");
    const easyRide = rides([
      ride("b", 19980819, {
        match: { kind: "confirmed", ...easy, outcome: "done-differently", by: "you" },
      }),
    ]);
    const bound = show(
      reviewed({ verdict: kept({ marker: { kind: "matched-to", name: "Easy endurance" } }) }),
      easyRide,
    );
    const view = render(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-out-of-date]")).toHaveTextContent(
      "Written before you matched this ride to Thu’s Easy endurance.",
    );
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveClass("text-ink-2");
    await user.click(
      within(verdict()).getByRole("button", { name: "Write again (uses your model once)" }),
    );
    expect(bound.writeAgain).toHaveBeenCalledOnce();
    show(reviewed({ verdict: kept({ marker: { kind: "matched-extra" } }) }), matched(), bound);
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-out-of-date]")).toHaveTextContent(
      "Written before you matched this ride to Extra.",
    );
    show(
      reviewed({
        verdict: kept({ marker: { kind: "match-pending" } }),
        blocked: "waiting-for-match",
      }),
      matched(),
      bound,
    );
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-out-of-date]")).toHaveTextContent(
      "Written before this ride’s match changed.",
    );
    expect(within(verdict()).queryByRole("button")).toBeNull();
  });

  it("lists only the ride file, and the note, for a ride with no Plan", () => {
    const noPlan = rides([ride("b", 19980819, { name: "Café ride" })], null);
    show(reviewed({ verdict: kept({ usedPlan: false }) }), noPlan);
    const view = render(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride file$/u,
    );
    show(reviewed({ verdict: kept({ usedPlan: false, usedRideNote: true }) }), noPlan);
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride file and your note$/u,
    );
    show(reviewed({ verdict: kept({ usedPlan: false, from: "summary" }) }), noPlan);
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride summary$/u,
    );
  });

  it("names the note before the ride, both notes, and a typed-in ride's summary", () => {
    show(reviewed({ verdict: kept({ usedWorkoutNote: true }) }));
    const view = render(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      "Written Wed 19 Aug, 7:58 AM, from your ride file, your Plan and your note before the ride",
    );
    show(
      reviewed({
        verdict: kept({ trigger: "asked", usedWorkoutNote: true, usedRideNote: true }),
        replies: 2,
      }),
    );
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      "Written Wed 19 Aug, 7:58 AM, from your ride file, your Plan and both your notes",
    );
    show(reviewed({ verdict: kept({ from: "summary", trigger: "matched" }) }));
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride summary and your Plan$/u,
    );
  });

  it("says a kept verdict was written before the ride's laps arrived, in the line under its meta line", () => {
    show(reviewed({ verdict: kept({ marker: { kind: "laps-arrived" } }) }));
    render(<ActivityReviewView />);
    const meta = verdict().querySelector("[data-verdict-meta]");
    const line = verdict().querySelector('[data-verdict-out-of-date="laps-arrived"]');
    expect(line).toHaveTextContent("Written before this ride’s laps arrived.");
    expect(line).toHaveClass("border-t", "text-warn-ink");
    expect(meta).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride file and your Plan$/u,
    );
    expect(meta?.compareDocumentPosition(line as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const button = within(verdict()).getByRole("button", {
      name: "Write again (uses your model once)",
    });
    expect(line).toContainElement(button);
  });

  it("shows one reason at a time: a newer note before the laps", () => {
    show(
      reviewed({
        verdict: kept({ marker: { kind: "laps-arrived" } }),
        note: { text: "Legs heavy.", savedAtMs: WRITTEN_AT + 1 },
      }),
    );
    render(<ActivityReviewView />);
    const lines = verdict().querySelectorAll("[data-verdict-out-of-date]");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent("Your note is newer than this verdict.");
    expect(within(verdict()).getAllByRole("button")).toHaveLength(1);
  });

  it("keeps the reason but offers no Write again while the coach cannot write", () => {
    show(reviewed({ verdict: kept({ marker: { kind: "laps-arrived" } }), blocked: "no-model" }));
    render(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-out-of-date]")).toHaveTextContent(
      "Written before this ride’s laps arrived.",
    );
    expect(within(verdict()).queryByRole("button")).toBeNull();
  });

  it("shows the waiting card instead of a verdict and the table while the ride's file data is on its way", async () => {
    const user = userEvent.setup();
    const waiting = (fileCheckedAtMs: number | null) =>
      reviewed({
        verdict: { state: "not-written" },
        replies: 0,
        blocked: "waiting-for-file",
        fileCheckedAtMs,
      });
    const bound = show(waiting(null));
    const view = render(<ActivityReviewView />);
    expect(screen.queryByRole("region", { name: "Coach’s verdict" })).toBeNull();
    const card = screen.getByRole("region", { name: "Waiting for this ride’s file" });
    expect(card).toHaveTextContent(
      "The review starts by itself once intervals.icu has the ride file.",
    );
    const checked = card.querySelector('[aria-live="polite"]');
    expect(checked).toHaveTextContent("");
    show(waiting(new Date(1998, 7, 20, 13, 12).getTime()), matched(), bound);
    view.rerender(<ActivityReviewView />);
    expect(card.querySelector('[aria-live="polite"]')).toBe(checked);
    expect(checked).toHaveTextContent("Last checked 1:12 PM.");
    expect(card).not.toHaveTextContent("every 10 minutes");
    show(waiting(new Date(1998, 7, 19, 13, 12).getTime()), matched(), bound);
    view.rerender(<ActivityReviewView />);
    expect(checked).toHaveTextContent("Last checked on Wed 19 Aug at 1:12 PM.");
    expect(document.querySelector("[data-planned-done]")).toBeNull();
    await user.click(within(card).getByRole("button", { name: "Check now" }));
    expect(bound.checkNow).toHaveBeenCalledOnce();
  });

  it("says a verdict written from the summary was written before the ride's file arrived", () => {
    show(reviewed({ verdict: kept({ from: "summary", marker: { kind: "file-arrived" } }) }));
    render(<ActivityReviewView />);
    expect(verdict().querySelector('[data-verdict-out-of-date="file-arrived"]')).toHaveTextContent(
      "Written before this ride’s file arrived.",
    );
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride summary and your Plan$/u,
    );
    expect(
      within(verdict()).getByRole("button", { name: "Write again (uses your model once)" }),
    ).toBeVisible();
  });

  it("shows writing, an honest failure with Write again, and no button while it writes", async () => {
    const user = userEvent.setup();
    const bound = show(reviewed({ verdict: { state: "writing" } }));
    const view = render(<ActivityReviewView />);
    expect(within(verdict()).getByRole("status")).toHaveTextContent("Writing the coach’s verdict…");
    expect(within(verdict()).queryByRole("button")).toBeNull();
    show(
      reviewed({ verdict: { state: "failed", failedBy: "model", earlier: null } }),
      matched(),
      bound,
    );
    view.rerender(<ActivityReviewView />);
    expect(within(verdict()).getByRole("alert")).toHaveTextContent(
      "The coach could not write its verdict this time, so nothing was kept.",
    );
    expect(verdict().querySelector("[data-earlier-verdict]")).toBeNull();
    await user.click(
      within(verdict()).getByRole("button", { name: "Write again (uses your model once)" }),
    );
    expect(bound.writeAgain).toHaveBeenCalledOnce();
  });

  it("dates the meta line on any day, with the year only when it differs from today's", () => {
    show(reviewed({ verdict: kept({ writtenAtMs: new Date(1998, 7, 26, 10, 22).getTime() }) }));
    const view = render(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 26 Aug, 10:22 AM, from your ride file and your Plan$/u,
    );
    show(
      reviewed({
        verdict: kept({
          writtenAtMs: new Date(1998, 7, 26, 10, 22).getTime(),
          trigger: "asked",
          usedRideNote: true,
        }),
        replies: 2,
      }),
      rides(matched().rides, { weeks: 4 }, 19990110),
    );
    view.rerender(<ActivityReviewView />);
    expect(verdict().querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 26 Aug 1998, 10:22 AM, from your ride file, your Plan and your note$/u,
    );
  });

  it("keeps the earlier verdict under the failure line when Write again fails, with its reason but no second button", async () => {
    const user = userEvent.setup();
    const earlier = {
      text: "Three reps on target and the fourth stopped at 6 minutes.",
      writtenAtMs: WRITTEN_AT,
      trigger: "opened" as const,
      from: "file" as const,
      usedPlan: true,
      usedWorkoutNote: false,
      usedRideNote: false,
      marker: { kind: "current" as const },
      replies: 1,
    };
    const bound = show(
      reviewed({ verdict: { state: "failed", failedBy: "model", earlier }, replies: 2 }),
    );
    const view = render(<ActivityReviewView />);
    const section = verdict();
    expect(within(section).getByRole("alert")).toHaveTextContent(
      "The coach could not write a new verdict this time, so the earlier one stays.",
    );
    expect(section).not.toHaveTextContent("so nothing was kept");
    const kept = section.querySelector("[data-earlier-verdict]");
    expect(kept).toHaveTextContent("Three reps on target and the fourth stopped at 6 minutes.");
    expect(
      typeScale(kept?.querySelector("[data-verdict-text]") ?? null),
      "the earlier verdict uses the same prose type token as a kept one",
    ).toEqual(["text-base"]);
    expect(kept?.querySelector("[data-verdict-meta]")).toHaveTextContent(
      /^Written Wed 19 Aug, 7:58 AM, from your ride file and your Plan$/u,
    );
    expect(kept?.querySelector("[data-verdict-out-of-date]")).toBeNull();
    expect(section.textContent?.indexOf("could not write a new verdict")).toBeLessThan(
      section.textContent?.indexOf("Three reps") ?? 0,
    );
    await user.click(
      within(section).getByRole("button", { name: "Write again (uses your model once)" }),
    );
    expect(bound.writeAgain).toHaveBeenCalledOnce();
    show(
      reviewed({
        verdict: {
          state: "failed",
          failedBy: "model",
          earlier: { ...earlier, marker: { kind: "laps-arrived" } },
        },
        replies: 2,
      }),
      matched(),
      bound,
    );
    view.rerender(<ActivityReviewView />);
    const earlierLine = verdict().querySelector(
      "[data-earlier-verdict] [data-verdict-out-of-date]",
    );
    expect(earlierLine).toHaveTextContent(/^Written before this ride’s laps arrived\.$/u);
    expect(within(verdict()).getAllByRole("button")).toHaveLength(1);
  });

  it("with no AI, asks the athlete to choose one and takes them to Coach (Board 7b)", async () => {
    const user = userEvent.setup();
    useEnduragentStore.setState({ activeView: "activity-review" });
    show(reviewed({ verdict: { state: "not-written" }, replies: 0, blocked: "no-model" }));
    render(<ActivityReviewView />);
    expect(verdict()).toHaveTextContent(
      "Coach’s verdictChoose an AI to get the coach’s verdict on this ride.",
    );
    expect(verdict()).not.toHaveTextContent("Settings");
    await user.click(within(verdict()).getByRole("button", { name: "Choose AI" }));
    expect(useEnduragentStore.getState().activeView).toBe("chat");
  });

  it("says why there is no verdict when the ride has no file", () => {
    show(reviewed({ verdict: { state: "not-written" }, replies: 0, blocked: "no-file" }));
    render(<ActivityReviewView />);
    expect(verdict()).toHaveTextContent(
      "This ride has no file with power or heart rate, so the coach writes no verdict.",
    );
    expect(within(verdict()).queryByRole("button")).toBeNull();
  });

  it("says the verdict comes after the athlete answers the match", () => {
    const easy = planWorkout(1, 19980820, "Easy endurance");
    show(
      reviewed({ verdict: { state: "not-written" }, replies: 0, blocked: "waiting-for-match" }),
      rides([ride("b", 19980820, { match: { kind: "suggested", ...easy } })]),
    );
    render(<ActivityReviewView />);
    expect(
      screen.getByText(
        "The coach writes its verdict after you answer: one reply on your own model.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Coach’s verdict" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask the coach about this ride" })).toBeNull();
  });

  it("saves the athlete's note without touching the verdict", async () => {
    const user = userEvent.setup();
    const bound = show(reviewed());
    const view = render(<ActivityReviewView />);
    const note = screen.getByRole("textbox", { name: "Your note" });
    expect(note).toHaveAccessibleDescription(
      "Your note goes to the coach with this ride. Saving it does not rewrite the verdict unless you ask.",
    );
    const save = screen.getByRole("button", { name: "Save note" });
    expect(save).toBeDisabled();
    await user.type(note, "Legs heavy after Tuesday.");
    await user.click(save);
    expect(bound.saveNote).toHaveBeenCalledWith("Legs heavy after Tuesday.");
    expect(bound.writeAgain).not.toHaveBeenCalled();
    show(
      reviewed(
        { note: { text: "Legs heavy after Tuesday.", savedAtMs: WRITTEN_AT } },
        { note: "saved" },
      ),
      matched(),
      bound,
    );
    view.rerender(<ActivityReviewView />);
    expect(screen.getByText("Note saved.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveValue(
      "Legs heavy after Tuesday.",
    );
  });

  it("clears Note saved as soon as the athlete edits the note again", async () => {
    const user = userEvent.setup();
    show(
      reviewed(
        { note: { text: "Legs heavy after Tuesday.", savedAtMs: WRITTEN_AT } },
        { note: "saved" },
      ),
    );
    render(<ActivityReviewView />);
    expect(screen.getByText("Note saved.")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Your note" }), " And tired.");
    expect(screen.queryByText("Note saved.")).toBeNull();
    expect(screen.getByRole("button", { name: "Save note" })).toBeEnabled();
  });

  it("picks up a note saved elsewhere unless the athlete has unsaved edits", async () => {
    const user = userEvent.setup();
    const bound = show(reviewed({ note: { text: "First note.", savedAtMs: WRITTEN_AT } }));
    const view = render(<ActivityReviewView />);
    const note = () => screen.getByRole("textbox", { name: "Your note" });
    expect(note()).toHaveValue("First note.");
    show(
      reviewed({ note: { text: "Saved in another window.", savedAtMs: WRITTEN_AT + 1 } }),
      matched(),
      bound,
    );
    view.rerender(<ActivityReviewView />);
    expect(note()).toHaveValue("Saved in another window.");
    await user.clear(note());
    await user.type(note(), "My unsaved edit.");
    show(
      reviewed({ note: { text: "Saved again elsewhere.", savedAtMs: WRITTEN_AT + 2 } }),
      matched(),
      bound,
    );
    view.rerender(<ActivityReviewView />);
    expect(note()).toHaveValue("My unsaved edit.");
  });

  it("asks the coach about the ride with a draft that names it", async () => {
    const user = userEvent.setup();
    const bound = show(reviewed());
    render(<ActivityReviewView />);
    await user.click(screen.getByRole("button", { name: "Ask the coach about this ride" }));
    expect(bound.askCoach).toHaveBeenCalledWith(
      "What do you make of my ride “Threshold 4×8” on Wed 19 Aug?",
    );
  });
});
