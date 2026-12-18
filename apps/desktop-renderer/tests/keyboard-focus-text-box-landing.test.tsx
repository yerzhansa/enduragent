import type { ChatPlan, PlanChangeModel } from "@enduragent/coach-contract";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { Composer } from "../src/ui/coach-chat/Composer";
import { resetOwedFocus } from "../src/ui/coach-chat/line-focus";
import { PlanChangeCard } from "../src/ui/coach-chat/plan-change/PlanChangeCard";
import { resetFocusLanding } from "../src/ui/focus-landing";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const PLAN_ID = "01J00000000000000000000PLN";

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

beforeEach(() => {
  resetFocusLanding();
  resetOwedFocus();
});

afterEach(() => {
  cleanup();
  chat.close();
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

function fullChange(changeId: string): PlanChangeModel {
  const one = arriving(changeId, { kind: "weekday-duration", day: 3, minutes: 30 });
  return {
    ...one,
    diff: [
      ...one.diff,
      {
        workoutId: "w4",
        before: ride("w4", "2031-05-23", 45),
        after: ride("w4", "2031-05-23", 30),
      },
    ],
  };
}

describe("keyboard focus after the app gives focus back to the text box, then the coach replies with a card", () => {
  const plan = (pending: readonly PlanChangeModel[]): ChatPlan =>
    ({
      calendarConnected: false,
      changesPaused: null,
      creation: null,
      active: { planId: PLAN_ID, version: 3, name: "General fitness", todayChoice: null },
      pending,
      decided: [],
    }) as unknown as ChatPlan;

  function ChatWithCards() {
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

  const cards = [
    {
      kind: "Plan Change card",
      button: "Apply to Plan",
      change: fullChange("01J00000000000000000000FUL"),
    },
    {
      kind: "one-workout card",
      button: "Approve",
      change: arriving("01J00000000000000000000ONE", {
        kind: "weekday-duration",
        day: 5,
        minutes: 30,
      }),
    },
  ] as const;
  const afters = [
    { name: "types and sends with Enter", keys: "Thanks{Enter}" },
    { name: "types a letter and deletes it", keys: "x{Backspace}" },
  ] as const;

  for (const card of cards) {
    for (const after of afters) {
      it(`${card.button} on a ${card.kind}, then the athlete ${after.name}: the next card leaves focus in the text box`, async () => {
        chat = startChatOnScreen();
        chat.coach.answer = (method) =>
          method === "plan_change.apply"
            ? {
                status: "applied",
                changeId: card.change.changeId,
                revisionNumber: 2,
                version: 4,
                intervals: "not-connected",
              }
            : {};
        await act(() => chat.show(chatState({ plan: plan([card.change]) })));
        renderLocalized(<ChatWithCards />);
        const user = userEvent.setup();
        screen.getByRole("button", { name: card.button }).focus();
        await user.keyboard("{Enter}");
        await act(() => chat.show(chatState({ plan: plan([]) })));
        const box = screen.getByRole("textbox", { name: "Message your coach" });
        await waitFor(() => expect(box, "the app gives focus to the text box").toHaveFocus());
        await user.keyboard(after.keys);
        expect(box).toHaveValue("");
        const proposed = arriving("01J00000000000000000000PRP", {
          kind: "weekday-duration",
          day: 3,
          minutes: 30,
        });
        const stop = watchBody();
        await act(() => chat.show(chatState({ plan: plan([proposed]) })));
        stop();
        expect(box, "the new card does not take focus from the text box").toHaveFocus();
        expect(lost, "focus never sits on <body>").toEqual([]);
        const log = screen.getByRole("log", { name: "Coach conversation" });
        expect(log.querySelector('[data-coach-card="plan-change"]')).not.toBeNull();
      });
    }
  }
});
