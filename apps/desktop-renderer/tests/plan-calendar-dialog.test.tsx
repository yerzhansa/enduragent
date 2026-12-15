import type { ChatPlan, PlanCreationCardModel } from "@enduragent/coach-contract";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FlowCard } from "../src/ui/coach-chat/plan-creation/FlowCard";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { planCreationCard } from "./plan-creation-fixtures";

const ACTIVE: NonNullable<ChatPlan["active"]> = {
  planId: "00000000000000000000000003",
  version: 2,
  name: "Steady riding",
  start: "1998-07-06",
  end: "1998-10-04",
  weeks: 12,
  status: "active",
  closeReason: null,
  closedAt: null,
  activatedAt: "1998-07-06",
  todayChoice: null,
  creationId: null,
  calendar: { status: "pending", window: null, currentThrough: null, error: null },
};

const WINDOW = { startDate: "1998-09-07", endDate: "1998-09-15" };

function plan(creation: PlanCreationCardModel, active: ChatPlan["active"]): ChatPlan {
  return {
    calendarConnected: true,
    changesPaused: null,
    creation,
    active,
    pending: [],
    decided: [],
  };
}

let chat: ReturnType<typeof startChatOnScreen>;

beforeEach(() => {
  chat = startChatOnScreen();
});
afterEach(() => {
  cleanup();
  chat.close();
});

async function openActivate(
  calendarWindow: PlanCreationCardModel["calendarWindow"],
  active: ChatPlan["active"],
) {
  const creation = { ...planCreationCard("draft"), calendarWindow };
  renderLocalized(<FlowCard />);
  await act(() => chat.show(chatState({ plan: plan(creation, active) })));
  await userEvent.setup().click(screen.getByRole("button", { name: "Activate Plan" }));
  return screen.getByRole("dialog");
}

describe("activation calendar consequence", () => {
  it.each([false, true])(
    "says what reaches the connected calendar when closing an active Plan is %s",
    async (closing) => {
      const dialog = await openActivate(WINDOW, closing ? ACTIVE : null);
      expect(
        within(dialog).getByText(
          closing
            ? "Nothing changes on intervals.icu until you approve the calendar changes on the next screen."
            : "Nothing goes to intervals.icu until you approve. The Calendar opens next with your first two Training Weeks.",
        ),
      ).toBeVisible();
      expect(
        within(dialog).getByText(
          closing
            ? "Steady riding closes and the new Plan starts now; today’s workout stays."
            : "The new Plan activates now.",
        ),
      ).toBeVisible();
      expect(
        within(dialog).getByRole("button", {
          name: closing ? "Activate new Plan" : "Activate Plan",
        }),
      ).toBeEnabled();
    },
  );

  it("says the calendar waits for intervals.icu when the creation has no calendar window", async () => {
    const dialog = await openActivate(null, null);
    expect(
      within(dialog).getByText("Calendar updates wait until intervals.icu is connected."),
    ).toBeVisible();
    expect(within(dialog).queryByText(/Nothing goes to intervals\.icu/u)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Activate Plan" })).toBeEnabled();
  });
});
