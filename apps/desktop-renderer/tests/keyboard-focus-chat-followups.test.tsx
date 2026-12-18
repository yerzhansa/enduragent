import type {
  ChatPlan,
  MorningCheckCard,
  PlanChangeModel,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { CoachRpcRemoteError } from "@enduragent/coach-client";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Composer } from "../src/ui/coach-chat/Composer";
import { resetOwedFocus } from "../src/ui/coach-chat/line-focus";
import { Entry } from "../src/ui/coach-chat/Messages";
import { CardShell } from "../src/ui/coach-chat/cards/CardShell";
import { PlanChangeCard } from "../src/ui/coach-chat/plan-change/PlanChangeCard";
import { FlowCard } from "../src/ui/coach-chat/plan-creation/FlowCard";
import { resetFocusLanding } from "../src/ui/focus-landing";
import { useEnduragentStore } from "../src/state/store";
import { chatState, memoryStorage, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { planCreationCard } from "./plan-creation-fixtures";

const TODAY = "1998-03-12";
const PLAN_ID = "01J00000000000000000000PLN";
const CHANGE_ID = "01J00000000000000000000CHG";

let chat: ReturnType<typeof startChatOnScreen>;
let lost: string[];

const watchBody = () => {
  lost = [];
  const onFocusOut = () =>
    queueMicrotask(() => {
      if (document.activeElement === document.body || document.activeElement === null)
        lost.push("body");
    });
  document.addEventListener("focusout", onFocusOut, true);
  return () => document.removeEventListener("focusout", onFocusOut, true);
};

const inLog = (children: ReactNode) => (
  <div role="log" aria-label="Coach conversation" tabIndex={-1}>
    {children}
  </div>
);

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function expectHeld(button: HTMLElement) {
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).not.toHaveAttribute("disabled");
}

beforeEach(() => {
  resetFocusLanding();
  resetOwedFocus();
});

afterEach(() => {
  cleanup();
  chat.close();
});

describe("keyboard focus after a busy Chat action", () => {
  it("Undo on a decided Plan Change keeps focus on Undo while the preview runs", async () => {
    chat = startChatOnScreen();
    chat.coach.answer = () => never();
    const plan = {
      calendarConnected: false,
      changesPaused: null,
      creation: null,
      active: { planId: PLAN_ID, version: 3, name: "General fitness", todayChoice: null },
      pending: [],
      decided: [
        {
          changeId: CHANGE_ID,
          status: "applied",
          title: "Limit weekday duration",
          intent: { kind: "weekday-duration", day: 3, minutes: 30 },
          resultRevisionNumber: 2,
          undo: { eligible: true },
          changedWorkouts: 2,
          shortDiff: [],
          eventSource: null,
        },
      ],
    } as unknown as ChatPlan;
    await act(() => chat.show(chatState({ plan })));
    renderLocalized(inLog(<PlanChangeCard changeId={CHANGE_ID} />));
    const user = userEvent.setup();
    const undo = screen.getByRole("button", { name: "Undo" });
    undo.focus();
    await user.keyboard("{Enter}");
    expectHeld(undo);
  });

  it("Review on today's choice keeps focus on the pressed button while the preview runs", async () => {
    chat = startChatOnScreen();
    chat.coach.answer = () => never();
    const plan = {
      calendarConnected: false,
      changesPaused: null,
      creation: null,
      active: {
        planId: PLAN_ID,
        version: 3,
        name: "General fitness",
        todayChoice: {
          date: "2031-05-14",
          dayStartMs: 0,
          eligible: [{ workoutId: "w1", name: "Controlled effort", minutes: 90, kind: "hard" }],
          blocked: [],
          reason: null,
        },
      },
      pending: [],
      decided: [],
    } as unknown as ChatPlan;
    await act(() => chat.show(chatState({ plan })));
    renderLocalized(inLog(<PlanChangeCard changeId={null} />));
    const user = userEvent.setup();
    const review = screen.getByRole("button", { name: "Review Controlled effort" });
    review.focus();
    await user.keyboard("{Enter}");
    expectHeld(review);
  });

  it("Attach files keeps focus on the button while the file picker is open", async () => {
    chat = startChatOnScreen(memoryStorage(), () => never());
    await act(() => chat.show(chatState({})));
    renderLocalized(<Composer onNewest={() => undefined} />);
    const user = userEvent.setup();
    const attach = screen.getByRole("button", { name: "Attach files" });
    attach.focus();
    await user.keyboard("{Enter}");
    expectHeld(attach);
  });

  it("Ride as planned hands focus to the receipt line that replaces the card", async () => {
    chat = startChatOnScreen();
    const answered = deferred<unknown>();
    chat.coach.answer = () => answered.promise;
    const morning: MorningCheckCard = {
      cardType: "morning-check",
      localDay: TODAY,
      workout: { planWorkoutId: `${"0".repeat(24)}11`, name: "Long ride", durationS: 6_000 },
      facts: { hrv: null, sleepS: null, form: null, restingHeartRateBpm: null },
      body: null,
      actions: ["ride-as-planned", "make-it-easier"],
    };
    const cardId = `card:morning-check:${TODAY}`;
    const item = {
      seq: 2,
      localDay: TODAY,
      entry: { kind: "card", cardId, recordedAt: `${TODAY}T07:00:00.000Z`, card: morning },
    } as TimelinePageItem;
    const resolved = {
      seq: 3,
      localDay: TODAY,
      entry: {
        kind: "card-resolved",
        cardId,
        recordedAt: `${TODAY}T08:00:00.000Z`,
        resolution: { answer: "ride-as-planned", workout: morning.workout },
      },
    } as TimelinePageItem;
    await act(() => chat.show(chatState({ today: TODAY, items: [item] })));
    const { rerender } = renderLocalized(inLog(<Entry item={item} />));
    const user = userEvent.setup();
    const ride = screen.getByRole("button", { name: "Ride as planned" });
    ride.focus();
    await user.keyboard("{Enter}");
    expectHeld(ride);
    const stop = watchBody();
    await act(async () => {
      answered.resolve({ schemaVersion: 1, status: "answered", item: resolved });
      await chat.show(chatState({ today: TODAY, items: [item, resolved] }));
      rerender(inLog(<Entry item={item} />));
    });
    stop();
    expect(
      screen.getByText("Riding as planned · Long ride, 1 h 40 min").closest("p"),
    ).toHaveFocus();
    expect(lost, "focus never sits on <body>").toEqual([]);
  });

  for (const ending of ["discard", "activate"] as const) {
    it(`${ending === "discard" ? "Discard creation" : "Activate Plan"} keeps focus on the pressed button, then hands it to the line that ends Plan creation`, async () => {
      chat = startChatOnScreen();
      const saved = deferred<unknown>();
      chat.coach.answer = (method) => {
        if (method === `plan_creation.${ending}`) return saved.promise;
        throw new Error(`no answer for ${method}`);
      };
      const creation = planCreationCard("draft");
      const plan = (value: typeof creation | null): ChatPlan => ({
        calendarConnected: true,
        changesPaused: null,
        creation: value,
        active: null,
        pending: [],
        decided: [],
      });
      await act(() => chat.show(chatState({ plan: plan(creation) })));
      renderLocalized(inLog(<FlowCard />));
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("button", { name: ending === "discard" ? "Discard" : "Activate Plan" }),
      );
      const dialog = await screen.findByRole("dialog");
      const pressed = within(dialog).getByRole("button", {
        name: ending === "discard" ? "Discard creation" : "Activate Plan",
      });
      pressed.focus();
      await user.keyboard("{Enter}");
      expectHeld(pressed);
      const stop = watchBody();
      await act(async () => {
        saved.resolve(
          ending === "discard"
            ? { status: "discarded" }
            : { status: "activated", planId: PLAN_ID, version: 1 },
        );
        await Promise.resolve();
      });
      await act(() => chat.show(chatState({ plan: plan(null) })));
      stop();
      const line = await screen.findByText(
        ending === "discard" ? "Plan creation discarded" : "Plan activated locally.",
      );
      expect(line.closest("p")).toHaveFocus();
      expect(lost, "focus never sits on <body>").toEqual([]);
    });
  }
});

describe("keyboard focus after Plan creation's confirm fails", () => {
  const failures = [
    {
      name: "Activate Plan refused because the Plan changed",
      method: "plan_creation.activate",
      opens: "Activate Plan",
      pressed: "Activate Plan",
      answer: () => {
        throw new CoachRpcRemoteError(-32000, "refused", { code: "version-conflict" });
      },
    },
    {
      name: "Activate Plan with no clear answer",
      method: "plan_creation.activate",
      opens: "Activate Plan",
      pressed: "Activate Plan",
      answer: () => {
        throw new Error("lost");
      },
    },
    {
      name: "Activate Plan rejected",
      method: "plan_creation.activate",
      opens: "Activate Plan",
      pressed: "Activate Plan",
      answer: () => ({ status: "rejected", reason: "stale-version" }),
    },
    {
      name: "Discard creation refused",
      method: "plan_creation.discard",
      opens: "Discard",
      pressed: "Discard creation",
      answer: () => ({ status: "rejected", reason: "stale-version" }),
    },
  ] as const;

  for (const failure of failures) {
    it(`${failure.name}: focus goes back to the card's ${failure.opens} button and the alert says why`, async () => {
      chat = startChatOnScreen();
      chat.coach.answer = (method) => {
        if (method === failure.method) return failure.answer();
        throw new Error(`no answer for ${method}`);
      };
      const creation = planCreationCard("draft");
      await act(() =>
        chat.show(
          chatState({
            plan: {
              calendarConnected: true,
              changesPaused: null,
              creation,
              active: null,
              pending: [],
              decided: [],
            },
          }),
        ),
      );
      renderLocalized(inLog(<FlowCard />));
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: failure.opens }));
      const dialog = await screen.findByRole("dialog");
      const pressed = within(dialog).getByRole("button", { name: failure.pressed });
      pressed.focus();
      const stop = watchBody();
      await user.keyboard("{Enter}");
      await screen.findByRole("alert");
      stop();
      expect(screen.queryByRole("dialog")).toBeNull();
      const opener = screen.getByRole("button", { name: failure.opens });
      expect(opener).toHaveFocus();
      expect(lost, "focus never sits on <body>").toEqual([]);
    });
  }
});

const ride = (id: string, date: string, minutes: number) => ({
  id,
  name: "Easy ride",
  kind: "endurance" as const,
  date,
  minutes,
  pinned: false,
  guidance: "",
  power: null,
});

function arriving(changeId: string, intent: PlanChangeModel["intent"]): PlanChangeModel {
  return {
    changeId,
    planId: PLAN_ID,
    baseRevisionNumber: 1,
    status: "pending",
    title: "Arriving change",
    intent,
    diff: [
      {
        workoutId: "w3",
        before: ride("w3", "2031-05-16", 45),
        after: ride("w3", "2031-05-16", 30),
      },
    ],
    totals: {
      before: { plan: 45, weeks: [{ number: 1, minutes: 45 }] },
      after: { plan: 30, weeks: [{ number: 1, minutes: 30 }] },
    },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: null,
    undo: null,
    confidence: "Moderate confidence",
    premises: [],
  } as PlanChangeModel;
}

function Cards(props: { readonly first: string | null }) {
  const pending = useEnduragentStore((store) => store.coachChat.state?.plan?.pending ?? []);
  return (
    <>
      <nav aria-label="Main navigation">
        <button type="button">Calendar</button>
      </nav>
      <div role="log" aria-label="Coach conversation" tabIndex={-1}>
        <PlanChangeCard changeId={props.first} />
        {pending.map((change) => (
          <PlanChangeCard key={change.changeId} changeId={change.changeId} />
        ))}
      </div>
      <textarea id="message" aria-label="Message your coach" />
    </>
  );
}

const presses = [
  {
    name: "Undo",
    first: CHANGE_ID,
    arrive: arriving("01J00000000000000000000NVS", { kind: "inverse", changeId: CHANGE_ID }),
    plan: (): ChatPlan =>
      ({
        calendarConnected: false,
        changesPaused: null,
        creation: null,
        active: { planId: PLAN_ID, version: 3, name: "General fitness", todayChoice: null },
        pending: [],
        decided: [
          {
            changeId: CHANGE_ID,
            status: "applied",
            title: "Limit weekday duration",
            intent: { kind: "weekday-duration", day: 3, minutes: 30 },
            resultRevisionNumber: 2,
            undo: { eligible: true },
            changedWorkouts: 2,
            shortDiff: [],
            eventSource: null,
          },
        ],
      }) as unknown as ChatPlan,
  },
  {
    name: "Review Controlled effort",
    first: null,
    arrive: arriving("01J00000000000000000000CHS", { kind: "choose-workout", workoutId: "w1" }),
    plan: (): ChatPlan =>
      ({
        calendarConnected: false,
        changesPaused: null,
        creation: null,
        active: {
          planId: PLAN_ID,
          version: 3,
          name: "General fitness",
          todayChoice: {
            date: "2031-05-14",
            dayStartMs: 0,
            eligible: [{ workoutId: "w1", name: "Controlled effort", minutes: 90, kind: "hard" }],
            blocked: [],
            reason: null,
          },
        },
        pending: [],
        decided: [],
      }) as unknown as ChatPlan,
  },
] as const;

describe("keyboard focus when the change card from Undo or Review arrives", () => {
  const places = [
    { where: "stays on the pressed button", move: () => undefined, stays: false },
    {
      where: "Tabs to a sidebar item",
      move: () => screen.getByRole("button", { name: "Calendar" }).focus(),
      stays: true,
    },
    {
      where: "Tabs to the empty text box",
      move: () => screen.getByRole("textbox", { name: "Message your coach" }).focus(),
      stays: true,
    },
  ] as const;

  for (const press of presses) {
    for (const place of places) {
      it(`${press.name}: the athlete ${place.where} while the preview is out`, async () => {
        chat = startChatOnScreen();
        const previewed = deferred<unknown>();
        chat.coach.answer = () => previewed.promise;
        const plan = press.plan();
        await act(() => chat.show(chatState({ plan })));
        renderLocalized(<Cards first={press.first} />);
        const user = userEvent.setup();
        const button = screen.getByRole("button", { name: press.name });
        button.focus();
        await user.keyboard("{Enter}");
        act(() => place.move());
        const before = document.activeElement;
        const stop = watchBody();
        await act(async () => {
          previewed.resolve({ status: "previewed", change: press.arrive, version: 4 });
          await chat.show(chatState({ plan: { ...plan, pending: [press.arrive] } }));
        });
        stop();
        const heading = screen.getAllByRole("heading", { level: 3 }).at(-1);
        if (place.stays) expect(document.activeElement).toBe(before);
        else expect(heading).toHaveFocus();
        expect(lost, "focus never sits on <body>").toEqual([]);
      });
    }
  }
});

describe("keyboard focus when the coach proposes a change after an Enter-send", () => {
  it("focus stays in the text box, and Shift+Tab reaches the new card", async () => {
    chat = startChatOnScreen();
    const plan = {
      calendarConnected: false,
      changesPaused: null,
      creation: null,
      active: { planId: PLAN_ID, version: 3, name: "General fitness", todayChoice: null },
      pending: [],
      decided: [],
    } as unknown as ChatPlan;
    await act(() => chat.show(chatState({ plan })));
    function View() {
      const pending = useEnduragentStore((store) => store.coachChat.state?.plan?.pending ?? []);
      return (
        <>
          <div role="log" aria-label="Coach conversation" tabIndex={-1}>
            {pending.map((change) => (
              <PlanChangeCard key={change.changeId} changeId={change.changeId} />
            ))}
          </div>
          <Composer onNewest={() => undefined} />
        </>
      );
    }
    renderLocalized(<View />);
    const user = userEvent.setup();
    const box = screen.getByRole("textbox", { name: "Message your coach" });
    await user.click(box);
    await user.type(box, "Wednesdays at most 30 minutes please{Enter}");
    expect(chat.coach.actions.some((action) => action.kind === "send")).toBe(true);
    expect(box).toHaveValue("");
    expect(box).toHaveFocus();
    const proposed = arriving("01J00000000000000000000PRP", {
      kind: "weekday-duration",
      day: 3,
      minutes: 30,
    });
    const stop = watchBody();
    await act(() => chat.show(chatState({ plan: { ...plan, pending: [proposed] } })));
    stop();
    expect(box, "the new card does not take focus from the text box").toHaveFocus();
    expect(lost, "focus never sits on <body>").toEqual([]);
    const card = document.querySelector('[data-coach-card="plan-change"]');
    let presses = 0;
    while (presses < 10 && card?.contains(document.activeElement) !== true) {
      await user.keyboard("{Shift>}{Tab}{/Shift}");
      presses += 1;
    }
    expect(card?.contains(document.activeElement), "Shift+Tab reaches the new card").toBe(true);
    expect(presses, "the card is one Shift+Tab from the text box").toBe(1);
  });
});

function RideCard() {
  const [busy, setBusy] = useState(false);
  return (
    <CardShell
      card="morning-check"
      eyebrow="Morning check"
      title="Ride today?"
      busy={busy}
      actions={[
        {
          id: "ride",
          label: "Ride as planned",
          emphasis: "primary",
          disabled: busy,
          onClick: () => setBusy(true),
        },
      ]}
    />
  );
}

function CardsWithRide(props: { readonly first: string | null }) {
  const pending = useEnduragentStore((store) => store.coachChat.state?.plan?.pending ?? []);
  return (
    <div role="log" aria-label="Coach conversation" tabIndex={-1}>
      {props.first === undefined ? null : <PlanChangeCard changeId={props.first} />}
      <RideCard />
      {pending.map((change) => (
        <PlanChangeCard key={change.changeId} changeId={change.changeId} />
      ))}
    </div>
  );
}

describe("keyboard focus when a change card arrives while the athlete works another card", () => {
  for (const press of presses) {
    for (const how of ["keyboard", "mouse"] as const) {
      it(`${press.name}, then Ride as planned (${how}): the arriving card leaves focus on Ride`, async () => {
        chat = startChatOnScreen();
        const previewed = deferred<unknown>();
        chat.coach.answer = (method) =>
          method === "plan_change.preview" ? previewed.promise : new Promise(() => undefined);
        const plan = press.plan();
        await act(() => chat.show(chatState({ plan })));
        renderLocalized(<CardsWithRide first={press.first} />);
        const user = userEvent.setup();
        const button = screen.getByRole("button", { name: press.name });
        button.focus();
        await user.keyboard("{Enter}");
        const ride = screen.getByRole("button", { name: "Ride as planned" });
        if (how === "keyboard") {
          ride.focus();
          await user.keyboard("{Enter}");
        } else {
          await user.click(ride);
        }
        expect(ride).toHaveFocus();
        expect(ride).toHaveAttribute("aria-disabled", "true");
        const stop = watchBody();
        await act(async () => {
          previewed.resolve({ status: "previewed", change: press.arrive, version: 4 });
          await chat.show(chatState({ plan: { ...plan, pending: [press.arrive] } }));
        });
        stop();
        expect(ride, "the arriving card does not take focus from Ride as planned").toHaveFocus();
        expect(ride).toHaveAttribute("aria-disabled", "true");
        expect(lost, "focus never sits on <body>").toEqual([]);
      });
    }
  }

  it("a card the coach proposes leaves focus on a busy button the athlete pressed in the log", async () => {
    chat = startChatOnScreen();
    const plan = presses[0].plan();
    await act(() => chat.show(chatState({ plan: { ...plan, decided: [] } })));
    renderLocalized(<CardsWithRide first={null} />);
    const user = userEvent.setup();
    const ride = screen.getByRole("button", { name: "Ride as planned" });
    ride.focus();
    await user.keyboard("{Enter}");
    const proposed = arriving("01J00000000000000000000PRP", {
      kind: "weekday-duration",
      day: 3,
      minutes: 30,
    });
    await act(() => chat.show(chatState({ plan: { ...plan, decided: [], pending: [proposed] } })));
    expect(ride, "a proposed card does not take focus from a pressed log button").toHaveFocus();
  });
});

describe("keyboard focus when a coach reply brings a Plan Change card", () => {
  const plan = (pending: readonly PlanChangeModel[]): ChatPlan =>
    ({
      calendarConnected: false,
      changesPaused: null,
      creation: null,
      active: { planId: PLAN_ID, version: 3, name: "General fitness", todayChoice: null },
      pending,
      decided: [],
    }) as unknown as ChatPlan;
  const proposed = arriving("01J00000000000000000000PRP", {
    kind: "weekday-duration",
    day: 3,
    minutes: 30,
  });

  it("focus the athlete put on the conversation stays there, and the conversation holds the card", async () => {
    chat = startChatOnScreen();
    await act(() => chat.show(chatState({ plan: plan([]) })));
    renderLocalized(<Cards first={null} />);
    const user = userEvent.setup();
    const log = screen.getByRole("log", { name: "Coach conversation" });
    await user.click(log);
    expect(log).toHaveFocus();
    const stop = watchBody();
    await act(() => chat.show(chatState({ plan: plan([proposed]) })));
    stop();
    expect(log, "the card does not take focus from the conversation").toHaveFocus();
    expect(log.querySelector('[data-coach-card="plan-change"]')).not.toBeNull();
    expect(lost, "focus never sits on <body>").toEqual([]);
  });

  it("after Approve gives focus back to the text box and the athlete types, a new card leaves it there", async () => {
    chat = startChatOnScreen();
    const first = arriving("01J00000000000000000000FST", {
      kind: "weekday-duration",
      day: 5,
      minutes: 30,
    });
    chat.coach.answer = (method) =>
      method === "plan_change.apply"
        ? {
            status: "applied",
            changeId: first.changeId,
            revisionNumber: 2,
            version: 4,
            intervals: "not-connected",
          }
        : {};
    await act(() => chat.show(chatState({ plan: plan([first]) })));
    renderLocalized(<Cards first={null} />);
    const user = userEvent.setup();
    const approve = screen.getByRole("button", { name: "Approve" });
    approve.focus();
    await user.keyboard("{Enter}");
    await act(() => chat.show(chatState({ plan: plan([]) })));
    const box = screen.getByRole("textbox", { name: "Message your coach" });
    await waitFor(() => expect(box).toHaveFocus());
    await user.type(box, "Thanks, and");
    await act(() => chat.show(chatState({ plan: plan([proposed]) })));
    expect(box, "a new card does not take focus while the athlete types").toHaveFocus();
    expect(box).toHaveValue("Thanks, and");
  });

  it("after Approve gives focus back to the text box, a new card leaves it there even before the athlete types", async () => {
    chat = startChatOnScreen();
    const first = arriving("01J00000000000000000000FST", {
      kind: "weekday-duration",
      day: 5,
      minutes: 30,
    });
    chat.coach.answer = (method) =>
      method === "plan_change.apply"
        ? {
            status: "applied",
            changeId: first.changeId,
            revisionNumber: 2,
            version: 4,
            intervals: "not-connected",
          }
        : {};
    await act(() => chat.show(chatState({ plan: plan([first]) })));
    renderLocalized(<Cards first={null} />);
    const user = userEvent.setup();
    const approve = screen.getByRole("button", { name: "Approve" });
    approve.focus();
    await user.keyboard("{Enter}");
    await act(() => chat.show(chatState({ plan: plan([]) })));
    const box = screen.getByRole("textbox", { name: "Message your coach" });
    await waitFor(() => expect(box).toHaveFocus());
    await act(() => chat.show(chatState({ plan: plan([proposed]) })));
    expect(box, "a new card does not take focus from the idle text box").toHaveFocus();
  });
});
