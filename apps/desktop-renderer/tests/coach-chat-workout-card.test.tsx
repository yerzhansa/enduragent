import type {
  ChatState,
  TimelinePageItem,
  WorkoutCardItem,
  WorkoutCardView,
  WorkoutFacts,
  WorkoutStepView,
} from "@enduragent/coach-contract";
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { WorkoutEntry } from "../src/ui/coach-chat/workout/WorkoutEntry";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

type Step = Extract<WorkoutStepView, { kind: "step" }>;
const step = (
  seconds: number,
  intent: Step["intent"],
  target: Step["target"],
  values: Partial<Step> = {},
): Step => ({ kind: "step", label: null, seconds, intent, target, cadenceRpm: null, ...values });
const watts = (low: number, high = low) => ({ kind: "steady", unit: "watts", low, high }) as const;
const ramp = (from: number, to: number, unit: "watts" | "percent_ftp" = "watts") =>
  ({ kind: "ramp", unit, from, to }) as const;
const repeat = (times: number, steps: WorkoutStepView[]): WorkoutStepView => ({
  kind: "repeat",
  times,
  steps,
});

const FOUR_BY_TEN: WorkoutFacts = {
  name: "4 × 10 min at 120 W",
  date: "1998-12-09",
  durationSeconds: 5_400,
  trainingLoad: null,
  description: null,
  power: { unit: "watts", low: 90, high: 120 },
  steps: [
    step(600, "warmup", ramp(90, 100)),
    repeat(4, [step(600, "work", watts(120)), step(600, "recovery", watts(100))]),
  ],
};
const TWO_BY_TEN: WorkoutFacts = {
  ...FOUR_BY_TEN,
  name: "2 × 10 min at 120 W",
  durationSeconds: 3_000,
  steps: [
    step(600, "warmup", ramp(90, 100)),
    repeat(2, [step(600, "work", watts(120)), step(600, "recovery", watts(100))]),
  ],
};
const ride = (name: string, date: string, durationSeconds: number): WorkoutFacts => ({
  ...TWO_BY_TEN,
  name,
  date,
  durationSeconds,
});

const workout = (values: Partial<WorkoutCardItem> = {}): WorkoutCardItem => ({
  id: "workout-1",
  change: "create",
  sport: "cycling",
  before: null,
  after: TWO_BY_TEN,
  mismatch: null,
  delivery: "not-tried",
  ...values,
});
const THREE = [
  workout({ id: "a", after: ride("Openers", "1998-12-15", 2_700) }),
  workout({ id: "b", after: ride("2 × 10 min at 120 W", "1998-12-17", 3_000) }),
  workout({ id: "c", after: ride("Easy spin", "1998-12-18", 3_600) }),
];
const READY = { kind: "ready", note: "none" } as const;
const view = (
  state: WorkoutCardView["state"],
  workouts: WorkoutCardItem[] = [workout()],
  revision = 1,
): WorkoutCardView => ({ setId: "set-1", revision, entrySeq: null, workouts, state });

const delivered = (deliveries: WorkoutCardItem["delivery"][]) =>
  THREE.map((item, index) => ({ ...item, delivery: deliveries[index] ?? "not-tried" }));

describe("the workout card", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    chat = startChatOnScreen();
    renderLocalized(<ChatView />);
  });
  afterEach(() => {
    chat.close();
    vi.unstubAllGlobals();
  });

  const show = (workoutView: WorkoutCardView, values: Partial<ChatState> = {}) =>
    act(() => chat.show(chatState({ today: "1998-12-08", workout: workoutView, ...values })));
  const card = () => {
    const found = document.querySelector<HTMLElement>('[data-coach-card="workout"]');
    if (found === null) throw new Error("no workout card on the screen");
    return found;
  };
  const buttons = () =>
    within(card())
      .queryAllByRole("button")
      .filter((button) => button.getAttribute("aria-expanded") === null)
      .filter((button) => !button.hasAttribute("data-info"))
      .map(
        (button) =>
          `${button.textContent}${(button as HTMLButtonElement).disabled ? " (off)" : ""}`,
      );
  const plain = (value: string | null) => (value ?? "").replaceAll("\u00a0", " ");
  const text = () => plain(card().textContent);
  const named = (name: string) => (shown: string) => plain(shown) === name;
  const factsShown = () =>
    within(card())
      .getAllByRole("definition")
      .map((fact) => plain(fact.textContent));

  it("FR-011: shows the date, duration, power, chart and steps, and says when the steps do not match the request", async () => {
    await show(
      view(READY, [
        workout({ after: FOUR_BY_TEN, mismatch: { askedSeconds: 3_000, stepsSeconds: 5_400 } }),
      ]),
    );
    expect(within(card()).getByRole("heading").textContent).toBe("4 × 10 min at 120 W");
    expect(text()).toContain("New workout");
    expect(factsShown()).toEqual(["Wed 9 Dec", "1h 30m", "90–120 W"]);
    const chart = within(card()).getByRole("img", { name: named("Power chart, 1h 30m") });
    expect(chart.textContent).toContain("Power (W)");
    expect(chart.textContent).toContain("1:30");
    const steps = within(card()).getByRole("list", { name: "Steps" });
    expect(steps.textContent).toContain("Warm-up");
    expect(steps.textContent).toContain("90 → 100 W");
    expect(text()).toContain("You asked for 50m; these steps add up to 1h 30m.");
    expect(buttons()).toEqual(["Send to intervals.icu", "Cancel"]);
  });

  it("FR-016: steps that repeat look different from steps that do not", async () => {
    const steps: WorkoutStepView[] = [
      step(900, "warmup", ramp(90, 100)),
      repeat(5, [
        step(240, "work", watts(130), { label: "Surge" }),
        step(360, "steady", watts(100)),
      ]),
      step(2_700, "steady", watts(105), { label: "Endurance" }),
      step(600, "cooldown", watts(90)),
    ];
    await show(
      view(READY, [workout({ after: { ...FOUR_BY_TEN, name: "Group ride sim", steps } })]),
    );
    const list = within(card()).getByRole("list", { name: "Steps" });
    const group = within(list).getByRole("group", { name: "Repeat 5 times" });
    expect(
      within(group)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["4mSurge130 W", "6mSteady100 W"]);
    const outside = [...list.children].filter((row) => !row.contains(group));
    expect(outside.map((row) => row.textContent)).toEqual([
      "15mWarm-up90 → 100 W",
      "45mEndurance105 W",
      "10mCool-down90 W",
    ]);
    expect(group.closest("li")?.getAttribute("data-repeat")).toBe("");
    expect(outside.every((row) => row.getAttribute("data-repeat") === null)).toBe(true);
  });

  it("B26: shows the load, percent of FTP, cadence and the text of a workout", async () => {
    const after: WorkoutFacts = {
      name: "3 × 10 min sweet spot",
      date: "1998-12-10",
      durationSeconds: 3_900,
      trainingLoad: 62,
      description: "Stay seated for the first two blocks.",
      power: { unit: "percent_ftp", low: 50, high: 94 },
      steps: [
        step(600, "warmup", ramp(50, 75, "percent_ftp")),
        repeat(3, [
          step(
            600,
            "work",
            { kind: "steady", unit: "percent_ftp", low: 88, high: 94 },
            { label: "Sweet spot", cadenceRpm: { low: 90, high: 90 } },
          ),
          step(300, "recovery", { kind: "steady", unit: "percent_ftp", low: 55, high: 55 }),
        ]),
      ],
    };
    await show(view(READY, [workout({ after })]));
    expect(factsShown()).toEqual(["Thu 10 Dec", "1h 5m", "50–94% of FTP", "62"]);
    expect(text()).toContain("Power (% of FTP)");
    expect(text()).toContain("88–94% · 90 rpm");
    expect(text()).toContain("50 → 75%");
    expect(text()).toContain("Stay seated for the first two blocks.");
  });

  it("B26: a workout with only text shows no chart and no power", async () => {
    const after: WorkoutFacts = {
      name: "Strength: legs and core",
      date: "1998-12-11",
      durationSeconds: 2_400,
      trainingLoad: null,
      description: "3 rounds: 10 squats.\nRest 1 minute between rounds.",
      power: null,
      steps: [],
    };
    await show(view(READY, [workout({ sport: "strength", after })]));
    expect(within(card()).queryByRole("img")).toBeNull();
    expect(factsShown()).toEqual(["Fri 11 Dec", "40m"]);
    expect(text()).toContain("New strength workout");
    expect(text()).toContain("Rest 1 minute between rounds.");
  });

  it("B26: a change of only the load says that the steps stay the same", async () => {
    const before: WorkoutFacts = {
      ...TWO_BY_TEN,
      name: "Easy spin",
      date: "1998-12-18",
      durationSeconds: 3_600,
      trainingLoad: 40,
      power: { unit: "watts", low: 95, high: 95 },
      steps: [step(3_600, "steady", watts(95))],
    };
    await show(
      view(READY, [
        workout({ change: "change", sport: null, before, after: { ...before, trainingLoad: 48 } }),
      ]),
    );
    expect(within(card()).getByRole("heading").textContent).toBe("Change Easy spin");
    expect(text()).toContain("Custom workout change");
    expect(factsShown()).toEqual(["Fri 18 Dec", "1h", "95 W", "40 → 48"]);
    expect(text()).toContain("The steps stay the same.");
    expect(within(card()).getAllByRole("img")).toHaveLength(1);
    expect(text()).toContain(
      "Replaces this workout on your intervals.icu calendar; your Plan stays the same.",
    );
  });

  it("B26: a change of only the text shows the text now and after", async () => {
    const before: WorkoutFacts = {
      ...TWO_BY_TEN,
      name: "Strength: legs and core",
      power: null,
      steps: [],
      description: "3 rounds.",
    };
    await show(
      view(READY, [
        workout({
          change: "change",
          sport: null,
          before,
          after: { ...before, description: "2 rounds." },
        }),
      ]),
    );
    const now = within(card()).getByRole("group", { name: "Now on intervals.icu" });
    const after = within(card()).getByRole("group", { name: "After you send" });
    expect(now.textContent).toContain("3 rounds.");
    expect(after.textContent).toContain("2 rounds.");
  });

  it("B24: a change of a sent workout shows both charts and what changed in the steps", async () => {
    const steps = (times: number, endurance: number): WorkoutStepView[] => [
      step(900, "warmup", ramp(90, 100)),
      repeat(times, [
        step(240, "work", watts(130), { label: "Surge" }),
        step(360, "steady", watts(100)),
      ]),
      step(endurance, "steady", watts(105), { label: "Endurance" }),
    ];
    const before = {
      ...FOUR_BY_TEN,
      name: "Group ride sim",
      durationSeconds: 7_200,
      steps: steps(5, 2_700),
    };
    const after = { ...before, durationSeconds: 5_400, steps: steps(3, 2_100) };
    await show(view(READY, [workout({ change: "change", sport: null, before, after })]));
    expect(factsShown()[1]).toBe("2h → 1h 30m");
    expect(
      within(card()).getByRole("img", { name: named("Now on intervals.icu, 2h") }),
    ).toBeTruthy();
    expect(within(card()).getByRole("img", { name: named("After you send, 1h 30m") })).toBeTruthy();
    expect(text()).toContain("Repeats 5 → 3 · Endurance 45m → 35m");
  });

  it("B24: a delete shows the workout now, what stays, and its own button", async () => {
    await show(
      view(READY, [workout({ change: "delete", sport: null, before: TWO_BY_TEN, after: null })]),
    );
    expect(within(card()).getByRole("heading").textContent).toBe("Delete 2 × 10 min at 120 W");
    expect(text()).toContain("No custom workout that day");
    expect(buttons()).toEqual(["Delete from intervals.icu", "Cancel"]);
    await show(
      view({ kind: "sending", done: 0 }, [
        workout({ change: "delete", sport: null, before: TWO_BY_TEN, after: null }),
      ]),
    );
    expect(buttons()).toEqual(["Deleting from intervals.icu… (off)", "Cancel (off)"]);
  });

  it("FR-012: Send, Cancel and every other press name the version on the screen", async () => {
    await show(view(READY, [workout()], 4));
    fireEvent.click(within(card()).getByRole("button", { name: "Send to intervals.icu" }));
    await act(async () => undefined);
    fireEvent.click(within(card()).getByRole("button", { name: "Cancel" }));
    await act(async () => undefined);
    expect(chat.coach.actions).toEqual([
      { kind: "workout", setId: "set-1", revision: 4, press: "send" },
      { kind: "workout", setId: "set-1", revision: 4, press: "cancel" },
    ]);
  });

  it("FR-012: both buttons wait while a press is on its way", async () => {
    let answer: (value: { status: "accepted" }) => void = () => undefined;
    chat.coach.act = () => new Promise((resolve) => (answer = resolve));
    await show(view(READY));
    fireEvent.click(within(card()).getByRole("button", { name: "Send to intervals.icu" }));
    expect(buttons()).toEqual(["Send to intervals.icu (off)", "Cancel (off)"]);
    await act(async () => undefined);
    act(() => answer({ status: "accepted" }));
    await waitFor(() => expect(buttons()).toEqual(["Send to intervals.icu", "Cancel"]));
  });

  it("US2.7: a card that changed at the click says so once, and Send works again", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "changed" });
    await show(view(READY));
    fireEvent.click(within(card()).getByRole("button", { name: "Send to intervals.icu" }));
    await act(async () => undefined);
    await show(view({ kind: "ready", note: "changed" }, [workout()], 2));
    const said = "Not sent: this workout just changed, so check it and send again.";
    expect(text().split(said)).toHaveLength(2);
    expect(buttons()).toEqual(["Send to intervals.icu", "Cancel"]);
  });

  it("a press that fails shows an error on the card, and one that comes too late shows nothing", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "failed" });
    await show(view(READY));
    fireEvent.click(within(card()).getByRole("button", { name: "Cancel" }));
    await act(async () => undefined);
    expect(within(card()).getByRole("alert").textContent).toBe(
      "That didn’t work. Please try again.",
    );
    chat.coach.act = () => ({ status: "refused", reason: "gone" });
    fireEvent.click(within(card()).getByRole("button", { name: "Cancel" }));
    await act(async () => undefined);
    expect(within(card()).queryByRole("alert")).toBeNull();
  });

  it("US2.3: a new version of the same card says it was updated and what changed", async () => {
    await show(view(READY, [workout({ after: FOUR_BY_TEN })], 1));
    expect(text()).not.toContain("Updated");
    await show(view({ kind: "updating" }, [workout({ after: FOUR_BY_TEN })], 1));
    expect(buttons()).toEqual(["Updating… (off)", "Cancel (off)"]);
    await show(view(READY, [workout({ after: TWO_BY_TEN })], 2));
    expect(document.querySelectorAll('[data-coach-card="workout"]')).toHaveLength(1);
    expect(text()).toContain("Updated");
    expect(text()).toContain("Duration 1h 30m → 50m · Repeats 4 → 2");
  });

  describe("FR-014: every state of B23, B25, B27 and B28 has its text and its buttons", () => {
    it("3a: sending keeps the full card, and both buttons wait", async () => {
      await show(view({ kind: "sending", done: 0 }));
      expect(within(card()).getByRole("list", { name: "Steps" })).toBeTruthy();
      expect(buttons()).toEqual(["Sending to intervals.icu… (off)", "Cancel (off)"]);
    });

    it("3e and 3i: not sure, then the look after Dismiss, then the wait after Check and try again", async () => {
      for (const cause of ["answer-lost", "app-closed"] as const) {
        await show(
          view({ kind: "unsure", cause, checking: null }, [workout({ delivery: "unknown" })]),
        );
        expect(text()).toContain("I’ll check intervals.icu first, so nothing is sent twice.");
        expect(buttons()).toEqual(["Check and try again", "Dismiss"]);
      }
      await show(
        view({ kind: "unsure", cause: "answer-lost", checking: "dismiss" }, [
          workout({ delivery: "unknown" }),
        ]),
      );
      expect(buttons()).toEqual(["Check and try again (off)", "Checking… (off)"]);
      await show(
        view({ kind: "unsure", cause: "answer-lost", checking: "check-again" }, [
          workout({ delivery: "unknown" }),
        ]),
      );
      expect(text()).toContain(
        "I’ll check intervals.icu again within a minute, then send only what hasn’t arrived.",
      );
      expect(buttons()).toEqual(["Checking… (off)", "Dismiss"]);
      fireEvent.click(within(card()).getByRole("button", { name: "Dismiss" }));
      await act(async () => undefined);
      expect(chat.coach.actions.at(-1)).toMatchObject({ press: "dismiss" });
    });

    it("3e with several workouts says which one is not sure", async () => {
      await show(
        view(
          { kind: "unsure", cause: "answer-lost", checking: null },
          delivered(["sent", "unknown"]),
        ),
      );
      expect(within(card()).getByRole("heading").textContent).toBe(
        "Three rides, Tue 15 – Fri 18 Dec",
      );
      expect(text()).toContain("New workouts · 3");
      expect(
        within(card())
          .getAllByRole("listitem")
          .map((row) => row.textContent),
      ).toEqual([
        "Openers · Tue 15 Dec · sent to intervals.icu",
        "2 × 10 min at 120 W · Thu 17 Dec · not sure: no answer from intervals.icu",
        "Easy spin · Fri 18 Dec · not sent",
      ]);
    });

    it("3f: the day changed in intervals.icu, and the new workouts of that day show", async () => {
      await show(
        view({
          kind: "ready",
          note: "day-changed",
          newOnDay: [{ date: "1998-12-09", name: "Recovery spin", durationSeconds: 1_800 }],
        }),
      );
      expect(text()).toContain("Wed 9 Dec changed in intervals.icu; review it before sending.");
      expect(text()).toContain("New on that day: Recovery spin · 30m");
      expect(buttons()).toEqual(["Send to intervals.icu", "Cancel"]);
    });

    it("3g: intervals.icu is not connected, and Connect opens the sign-in", async () => {
      const signIn = vi.fn();
      useEnduragentStore.setState({ requestIntervalsSignIn: signIn });
      await show(view({ kind: "ready", note: "not-connected" }));
      expect(text()).toContain("Connect intervals.icu to send workouts.");
      expect(buttons()).toEqual(["Connect intervals.icu", "Cancel"]);
      fireEvent.click(within(card()).getByRole("button", { name: "Connect intervals.icu" }));
      expect(signIn).toHaveBeenCalledOnce();
      expect(chat.coach.actions).toEqual([]);
    });

    it("3g′: connected, but no answer, and Try again sends", async () => {
      await show(view({ kind: "ready", note: "unreachable" }));
      expect(text()).toContain("Can’t reach intervals.icu right now.");
      expect(buttons()).toEqual(["Try again", "Cancel"]);
      fireEvent.click(within(card()).getByRole("button", { name: "Try again" }));
      await act(async () => undefined);
      expect(chat.coach.actions).toEqual([
        { kind: "workout", setId: "set-1", revision: 1, press: "send" },
      ]);
    });

    it("3d: one refused workout of three leaves two sent and offers the rest", async () => {
      await show(view({ kind: "partial", done: 2 }, delivered(["sent", "sent", "refused"])));
      expect(
        within(card())
          .getAllByRole("listitem")
          .map((row) => row.textContent),
      ).toEqual([
        "Openers · Tue 15 Dec · sent to intervals.icu",
        "2 × 10 min at 120 W · Thu 17 Dec · sent to intervals.icu",
        "Easy spin · Fri 18 Dec · not sent: intervals.icu refused it",
      ]);
      expect(buttons()).toEqual(["Retry remaining", "Dismiss"]);
      fireEvent.click(within(card()).getByRole("button", { name: "Retry remaining" }));
      await act(async () => undefined);
      expect(chat.coach.actions.at(-1)).toMatchObject({ press: "retry-remaining" });
    });

    it("3d: each reason why a workout was not sent", async () => {
      for (const [delivery, said] of [
        ["unreachable", "not sent: couldn’t reach intervals.icu"],
        ["not-connected", "not sent: intervals.icu was not connected"],
      ] as const) {
        await show(view({ kind: "partial", done: 1 }, delivered(["sent", delivery])));
        expect(within(card()).getAllByRole("listitem")[1]?.textContent).toContain(said);
      }
    });

    it("3d and 3p: with nothing sent the button is Try again, and one workout says why in a sentence", async () => {
      await show(view({ kind: "partial", done: 0 }, [workout({ delivery: "refused" })]));
      expect(text()).toContain("Not sent: intervals.icu refused it.");
      expect(buttons()).toEqual(["Try again", "Dismiss"]);
      await show(view({ kind: "partial", done: 0 }, [workout({ delivery: "not-tried" })]));
      expect(text()).toContain("Not sent to intervals.icu.");
      await show(view({ kind: "partial", done: 0 }, delivered([])));
      expect(buttons()).toEqual(["Try again", "Dismiss"]);
    });

    it("3f after a part was sent: the sent one stays in the list and Send counts the rest", async () => {
      await show(view(READY, delivered(["sent"])));
      expect(factsShown()).toEqual(["2 workouts", "1h 50m"]);
      expect(text()).toContain("Sent · Tue 15 Dec · 45m");
      expect(buttons()).toEqual(["Send 2 workouts", "Cancel"]);
    });

    it("B22: several new workouts show in one list, each with its steps on demand", async () => {
      await show(view(READY, THREE));
      expect(factsShown()).toEqual(["3 new", "2h 35m"]);
      expect(text()).toContain("Ask me to drop or change any of them before sending.");
      expect(within(card()).queryByRole("list", { name: "Steps" })).toBeNull();
      const toggle = within(card()).getAllByRole("button", { name: "Steps" })[1];
      fireEvent.click(toggle as HTMLElement);
      expect(within(card()).getByRole("list", { name: "Steps" })).toBeTruthy();
      expect(within(card()).getByRole("button", { name: "Hide steps" })).toBeTruthy();
      expect(buttons()).toEqual(["Send 3 workouts", "Cancel"]);
    });

    it("EC-12 and 3h: an expired card offers only Dismiss, with the reason", async () => {
      const said = {
        past: "Past days can’t be changed from here.",
        "not-ours": "Only coach-created workouts can be changed.",
        "account-changed":
          "You connected another intervals.icu account; connect the first one again to continue.",
        "day-passed": "Wed 9 Dec has passed; ask me for a new day.",
        deleted:
          "A workout here was deleted in intervals.icu; dismiss this card, then ask me for new workouts.",
      } as const;
      for (const [cause, sentence] of Object.entries(said)) {
        await show(view({ kind: "expired", cause: cause as keyof typeof said }));
        expect(text()).toContain(sentence);
        expect(buttons()).toEqual(["Dismiss"]);
        const dismiss = within(card()).getByRole("button", { name: "Dismiss" });
        expect(dismiss.dataset.emphasis, "Dismiss keeps the outline look alone").toBe("secondary");
      }
    });

    it("3k and 3m: a passed day with several workouts names Dismiss only when something was sent or is unknown", async () => {
      const expired = { kind: "expired", cause: "day-passed" } as const;
      await show(view(expired, delivered([])));
      expect(text()).toContain(
        "A workout’s day has passed, so nothing more can be sent; ask me for new workouts.",
      );
      await show(view(expired, delivered(["sent"])));
      expect(text()).toContain(
        "A workout’s day has passed, so nothing more can be sent; dismiss this card, then ask me.",
      );
      await show(view(expired, [workout({ delivery: "unknown" })]));
      expect(text()).toContain("dismiss this card, then ask me.");
    });

    it("each sentence has the tone of the board: a block is red, a wait is amber, a plain fact is grey", async () => {
      const toneOf = (said: string) =>
        [...card().querySelectorAll("[data-tone]")]
          .find((line) => plain(line.textContent).includes(said))
          ?.getAttribute("data-tone");
      await show(view({ kind: "ready", note: "not-connected" }));
      expect(toneOf("Connect intervals.icu to send workouts.")).toBe("danger");
      await show(view({ kind: "partial", done: 0 }, [workout({ delivery: "refused" })]));
      expect(toneOf("Not sent: intervals.icu refused it.")).toBe("danger");
      await show(view({ kind: "partial", done: 0 }, [workout()]));
      expect(toneOf("Not sent to intervals.icu.")).toBe("neutral");
      await show(view({ kind: "expired", cause: "day-passed" }));
      expect(toneOf("has passed; ask me for a new day.")).toBe("neutral");
      await show(view({ kind: "expired", cause: "past" }));
      expect(toneOf("Past days")).toBe("danger");
      await show(
        view(
          { kind: "unsure", cause: "answer-lost", checking: null },
          delivered(["sent", "unknown"]),
        ),
      );
      expect(toneOf("not sure: no answer")).toBe("warn");
      expect(toneOf("Easy spin")).toBe("neutral");
      expect(toneOf("I’ll check intervals.icu first")).toBe("warn");
    });

    it("3l: with another account, a sent workout names the first account", async () => {
      await show(view({ kind: "expired", cause: "account-changed" }, delivered(["sent"])));
      expect(within(card()).getAllByRole("listitem")[0]?.textContent).toBe(
        "Openers · Tue 15 Dec · sent to the first intervals.icu account",
      );
      expect(buttons()).toEqual(["Dismiss"]);
    });
  });
});

describe("FR-014: the line of a decided workout card", () => {
  const resolved = (
    answer: "workout-sent" | "workout-canceled",
    workouts: { name: string; sent: boolean | "unknown"; change?: string; isTwice?: true }[],
  ): TimelinePageItem =>
    ({
      seq: 9,
      localDay: "1998-12-08",
      entry: {
        kind: "card-resolved",
        recordedAt: "1998-12-08T08:00:00.000Z",
        cardId: "card:workout:set-1",
        resolution: {
          answer,
          workouts: workouts.map(({ change = "create", ...rest }, index) => ({
            change,
            date: `1998-12-${String(15 + index)}`,
            durationS: 3_000,
            ...rest,
          })),
        },
      },
    }) as TimelinePageItem;
  const lines = (item: TimelinePageItem) => {
    const { container } = renderLocalized(<WorkoutEntry item={item} />);
    return [...container.querySelectorAll("[data-coach-card-line] p")].map(
      (line) => line.textContent,
    );
  };

  it("3b, 3c: one workout sent or not sent", () => {
    expect(lines(resolved("workout-sent", [{ name: "Ride", sent: true }]))).toEqual([
      "Sent Ride (Tue 15 Dec) to intervals.icu. Open Calendar",
    ]);
    expect(lines(resolved("workout-canceled", [{ name: "Ride", sent: false }]))).toEqual([
      "Not sent: Ride.",
    ]);
  });

  it("B24: a change and a delete", () => {
    expect(
      lines(resolved("workout-sent", [{ name: "Sim", sent: true, change: "change" }])),
    ).toEqual(["Changed Sim (Tue 15 Dec) on intervals.icu. Open Calendar"]);
    expect(
      lines(resolved("workout-canceled", [{ name: "Sim", sent: false, change: "delete" }])),
    ).toEqual(["Not deleted: Sim (Tue 15 Dec)."]);
  });

  it("3d after Dismiss: says what was sent and what was not", () => {
    const item = resolved("workout-canceled", [
      { name: "Openers", sent: true },
      { name: "Hard", sent: true },
      { name: "Easy spin", sent: false },
    ]);
    expect(lines(item)).toEqual([
      "Sent 2 of 3 workouts to intervals.icu. Not sent: Easy spin (Thu 17 Dec). Open Calendar",
    ]);
  });

  it("B27: a closed card that still does not know says to look in intervals.icu", () => {
    expect(lines(resolved("workout-canceled", [{ name: "Hard", sent: "unknown" }]))).toEqual([
      "No answer from intervals.icu for Hard (Tue 15 Dec); look there before you ask again.",
    ]);
    const several = resolved("workout-canceled", [
      { name: "Openers", sent: true },
      { name: "Hard", sent: "unknown" },
      { name: "Easy spin", sent: false },
    ]);
    expect(lines(several)).toEqual([
      "Sent 1 of 3 workouts to intervals.icu. Not sent: Easy spin (Thu 17 Dec). Open Calendar",
      "No answer from intervals.icu for Hard (Wed 16 Dec); look there before you ask again.",
    ]);
  });

  it("3o: a workout that is in intervals.icu twice gets its own line", () => {
    expect(lines(resolved("workout-sent", [{ name: "Ride", sent: true, isTwice: true }]))).toEqual([
      "Sent Ride (Tue 15 Dec) to intervals.icu. Open Calendar",
      "Ride (Tue 15 Dec) may be in intervals.icu twice; you can delete one copy there.",
    ]);
  });

  it("the card entry itself shows nothing, because the live card stands in its place", () => {
    const item = {
      seq: 8,
      localDay: "1998-12-08",
      entry: {
        kind: "card",
        recordedAt: "1998-12-08T08:00:00.000Z",
        cardId: "card:workout:set-1",
        card: { cardType: "workout", workouts: [] },
      },
    } as unknown as TimelinePageItem;
    expect(lines(item)).toEqual([]);
  });
});
